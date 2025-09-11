import ffmpeg from 'fluent-ffmpeg';
import { Storage } from '@google-cloud/storage';
import { logger } from '../utils/logger';
import { getDb } from './database';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);
const storage = new Storage();

interface MixingConfig {
  narrationPath: string;
  musicPath: string;
  musicVolumeDb: number;
  targetLufs: number;
}

interface HLSConfig {
  inputPath: string;
  segmentDuration: number;
  bitrateKbps: number;
}

export class AudioProcessor {
  private publicBucket: string;
  private privateBucket: string;

  constructor() {
    this.publicBucket = process.env.GCS_BUCKET_PUBLIC || 'zenlife-dev-public';
    this.privateBucket = process.env.GCS_BUCKET_PRIVATE || 'zenlife-dev-private';
  }

  async downloadFromGCS(gcsPath: string): Promise<string> {
    const match = gcsPath.match(/^gs:\/\/([^\/]+)\/(.+)$/);
    if (!match) {
      throw new Error('Invalid GCS path');
    }

    const [, bucketName, filePath] = match;
    const tempFile = `/tmp/${uuidv4()}_${path.basename(filePath)}`;

    await storage
      .bucket(bucketName)
      .file(filePath)
      .download({ destination: tempFile });

    return tempFile;
  }

  async uploadToGCS(localPath: string, gcsPath: string, makePublic = false): Promise<string> {
    const bucket = makePublic ? this.publicBucket : this.privateBucket;
    const destination = gcsPath.replace(/^gs:\/\/[^\/]+\//, '');

    await storage.bucket(bucket).upload(localPath, {
      destination,
      metadata: {
        contentType: this.getContentType(localPath),
      },
    });

    if (makePublic) {
      await storage.bucket(bucket).file(destination).makePublic();
      return `https://storage.googleapis.com/${bucket}/${destination}`;
    }

    return `gs://${bucket}/${destination}`;
  }

  private getContentType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const contentTypes: { [key: string]: string } = {
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.wav': 'audio/wav',
      '.m3u8': 'application/vnd.apple.mpegurl',
      '.ts': 'video/mp2t',
    };
    return contentTypes[ext] || 'application/octet-stream';
  }

  async mixAudio(config: MixingConfig): Promise<string> {
    const narrationFile = await this.downloadFromGCS(config.narrationPath);
    const musicFile = await this.downloadFromGCS(config.musicPath);
    const outputFile = `/tmp/${uuidv4()}_mixed.mp3`;

    try {
      // Mix audio with FFmpeg
      await new Promise((resolve, reject) => {
        ffmpeg()
          .input(narrationFile)
          .input(musicFile)
          .complexFilter([
            // Adjust music volume (duck under narration)
            `[1:a]volume=${Math.pow(10, config.musicVolumeDb / 20)}[music]`,
            // Mix narration and music
            '[0:a][music]amix=inputs=2:duration=first:dropout_transition=3[mixed]',
            // Normalize to target LUFS
            `[mixed]loudnorm=I=${config.targetLufs}:TP=-1.5:LRA=11[normalized]`,
          ])
          .outputOptions([
            '-map', '[normalized]',
            '-codec:a', 'libmp3lame',
            '-b:a', '192k',
            '-ar', '44100',
          ])
          .output(outputFile)
          .on('end', resolve)
          .on('error', reject)
          .run();
      });

      // Upload mixed audio
      const gcsPath = `audio/mixed/${uuidv4()}.mp3`;
      const uploadedPath = await this.uploadToGCS(outputFile, gcsPath);

      // Clean up temp files
      fs.unlinkSync(narrationFile);
      fs.unlinkSync(musicFile);
      fs.unlinkSync(outputFile);

      logger.info('Audio mixing completed:', { path: uploadedPath });
      return uploadedPath;
    } catch (error) {
      // Clean up on error
      [narrationFile, musicFile, outputFile].forEach(file => {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file);
        }
      });
      throw error;
    }
  }

  async convertToHLS(config: HLSConfig): Promise<{ playlistUrl: string; segmentUrls: string[] }> {
    const inputFile = await this.downloadFromGCS(config.inputPath);
    const outputDir = `/tmp/hls_${uuidv4()}`;
    const playlistFile = path.join(outputDir, 'playlist.m3u8');

    fs.mkdirSync(outputDir, { recursive: true });

    try {
      // Convert to HLS using FFmpeg
      await new Promise((resolve, reject) => {
        ffmpeg(inputFile)
          .outputOptions([
            '-codec:a', 'aac',
            '-b:a', `${config.bitrateKbps}k`,
            '-hls_time', config.segmentDuration.toString(),
            '-hls_list_size', '0',
            '-hls_segment_filename', path.join(outputDir, 'segment_%03d.ts'),
            '-f', 'hls',
          ])
          .output(playlistFile)
          .on('end', resolve)
          .on('error', reject)
          .run();
      });

      // Upload HLS files to public bucket
      const hlsDir = `hls/${uuidv4()}`;
      const segmentUrls: string[] = [];

      // Upload playlist
      const playlistUrl = await this.uploadToGCS(
        playlistFile,
        `${hlsDir}/playlist.m3u8`,
        true
      );

      // Upload segments
      const segments = fs.readdirSync(outputDir).filter(f => f.endsWith('.ts'));
      for (const segment of segments) {
        const segmentPath = path.join(outputDir, segment);
        const segmentUrl = await this.uploadToGCS(
          segmentPath,
          `${hlsDir}/${segment}`,
          true
        );
        segmentUrls.push(segmentUrl);
      }

      // Clean up temp files
      fs.rmSync(outputDir, { recursive: true, force: true });
      fs.unlinkSync(inputFile);

      logger.info('HLS conversion completed:', { 
        playlist: playlistUrl,
        segments: segmentUrls.length 
      });

      return { playlistUrl, segmentUrls };
    } catch (error) {
      // Clean up on error
      if (fs.existsSync(outputDir)) {
        fs.rmSync(outputDir, { recursive: true, force: true });
      }
      if (fs.existsSync(inputFile)) {
        fs.unlinkSync(inputFile);
      }
      throw error;
    }
  }

  async analyzeLoudness(audioPath: string): Promise<{ lufs: number; peak: number }> {
    const inputFile = await this.downloadFromGCS(audioPath);

    try {
      // Use FFmpeg to analyze loudness
      const { stdout } = await execAsync(
        `ffmpeg -i "${inputFile}" -af "loudnorm=print_format=json" -f null - 2>&1 | grep -A 10 "loudnorm"`
      );

      const jsonMatch = stdout.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('Failed to analyze loudness');
      }

      const loudnessData = JSON.parse(jsonMatch[0]);

      fs.unlinkSync(inputFile);

      return {
        lufs: parseFloat(loudnessData.input_i),
        peak: parseFloat(loudnessData.input_tp),
      };
    } catch (error) {
      if (fs.existsSync(inputFile)) {
        fs.unlinkSync(inputFile);
      }
      throw error;
    }
  }
}

export async function processMixingJob(jobId: string): Promise<void> {
  const db = getDb();
  const processor = new AudioProcessor();

  try {
    const job = await db('publish_jobs').where({ id: jobId }).first();
    if (!job || job.type !== 'audio_mixing') {
      throw new Error('Invalid mixing job');
    }

    // Update status to running
    await db('publish_jobs')
      .where({ id: jobId })
      .update({
        status: 'running',
        started_at: new Date(),
      });

    // Mix audio
    const mixedPath = await processor.mixAudio(job.config as MixingConfig);

    // Analyze loudness
    const loudness = await processor.analyzeLoudness(mixedPath);

    // Update job as completed
    await db('publish_jobs')
      .where({ id: jobId })
      .update({
        status: 'completed',
        completed_at: new Date(),
        result: {
          mixed_path: mixedPath,
          loudness,
        },
      });

    // Create HLS conversion job
    await db('publish_jobs').insert({
      meditation_id: job.meditation_id,
      type: 'hls_conversion',
      status: 'pending',
      config: {
        inputPath: mixedPath,
        segmentDuration: 10,
        bitrateKbps: 128,
      },
    });

    logger.info('Mixing job completed:', { jobId });
  } catch (error) {
    logger.error('Mixing job failed:', error);

    await db('publish_jobs')
      .where({ id: jobId })
      .update({
        status: 'failed',
        error_message: (error as Error).message,
        retry_count: db.raw('retry_count + 1'),
      });

    throw error;
  }
}

export async function processHLSJob(jobId: string): Promise<void> {
  const db = getDb();
  const processor = new AudioProcessor();

  try {
    const job = await db('publish_jobs').where({ id: jobId }).first();
    if (!job || job.type !== 'hls_conversion') {
      throw new Error('Invalid HLS job');
    }

    // Update status to running
    await db('publish_jobs')
      .where({ id: jobId })
      .update({
        status: 'running',
        started_at: new Date(),
      });

    // Convert to HLS
    const hlsResult = await processor.convertToHLS(job.config as HLSConfig);

    // Update job as completed
    await db('publish_jobs')
      .where({ id: jobId })
      .update({
        status: 'completed',
        completed_at: new Date(),
        result: hlsResult,
      });

    // Update meditation with HLS URL
    await db('meditations')
      .where({ id: job.meditation_id })
      .update({
        hls_url: hlsResult.playlistUrl,
        audio_url: job.config.inputPath,
        status: 'ready',
      });

    logger.info('HLS job completed:', { jobId });
  } catch (error) {
    logger.error('HLS job failed:', error);

    await db('publish_jobs')
      .where({ id: jobId })
      .update({
        status: 'failed',
        error_message: (error as Error).message,
        retry_count: db.raw('retry_count + 1'),
      });

    throw error;
  }
}