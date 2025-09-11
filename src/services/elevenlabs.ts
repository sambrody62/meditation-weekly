import axios from 'axios';
import { Storage } from '@google-cloud/storage';
import { logger } from '../utils/logger';
import { getDb } from './database';
import * as fs from 'fs';
import { v4 as uuidv4 } from 'uuid';

const ELEVENLABS_API_URL = 'https://api.elevenlabs.io/v1';
const storage = new Storage();

interface VoiceSettings {
  stability: number;
  similarity_boost: number;
  style?: number;
  use_speaker_boost?: boolean;
}

interface TextToSpeechOptions {
  text: string;
  voiceId: string;
  modelId?: string;
  voiceSettings?: VoiceSettings;
}

interface MusicGenerationOptions {
  prompt: string;
  duration_seconds: number;
  format?: 'mp3' | 'wav';
}

export class ElevenLabsService {
  private apiKey: string;
  private bucket: string;

  constructor() {
    this.apiKey = process.env.ELEVENLABS_API_KEY || '';
    this.bucket = process.env.GCS_BUCKET_PRIVATE || 'zenlife-dev-private';
  }

  async generateSpeech(options: TextToSpeechOptions): Promise<string> {
    try {
      const response = await axios.post(
        `${ELEVENLABS_API_URL}/text-to-speech/${options.voiceId}`,
        {
          text: options.text,
          model_id: options.modelId || 'eleven_multilingual_v2',
          voice_settings: options.voiceSettings || {
            stability: 0.75,
            similarity_boost: 0.75,
            style: 0.5,
            use_speaker_boost: true,
          },
        },
        {
          headers: {
            'Accept': 'audio/mpeg',
            'xi-api-key': this.apiKey,
            'Content-Type': 'application/json',
          },
          responseType: 'stream',
        }
      );

      // Save to temporary file
      const tempFile = `/tmp/${uuidv4()}.mp3`;
      const writer = fs.createWriteStream(tempFile);
      response.data.pipe(writer);

      await new Promise<void>((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
      });

      // Upload to GCS
      const gcsPath = `audio/narration/${uuidv4()}.mp3`;
      await storage.bucket(this.bucket).upload(tempFile, {
        destination: gcsPath,
        metadata: {
          contentType: 'audio/mpeg',
        },
      });

      // Clean up temp file
      fs.unlinkSync(tempFile);

      logger.info('Speech generated and uploaded:', { path: gcsPath });
      return `gs://${this.bucket}/${gcsPath}`;
    } catch (error) {
      logger.error('Speech generation failed:', error);
      throw error;
    }
  }

  async generateMusic(options: MusicGenerationOptions): Promise<string> {
    try {
      const response = await axios.post(
        `${ELEVENLABS_API_URL}/music-generation`,
        {
          text: options.prompt,
          duration_seconds: options.duration_seconds,
          format: options.format || 'mp3',
        },
        {
          headers: {
            'xi-api-key': this.apiKey,
            'Content-Type': 'application/json',
          },
        }
      );

      // Poll for completion
      const generationId = response.data.generation_id;
      let musicUrl = '';
      let attempts = 0;
      const maxAttempts = 60; // 5 minutes timeout

      while (attempts < maxAttempts) {
        const statusResponse = await axios.get(
          `${ELEVENLABS_API_URL}/music-generation/${generationId}`,
          {
            headers: {
              'xi-api-key': this.apiKey,
            },
          }
        );

        if (statusResponse.data.status === 'complete') {
          musicUrl = statusResponse.data.audio_url;
          break;
        } else if (statusResponse.data.status === 'failed') {
          throw new Error('Music generation failed');
        }

        // Wait 5 seconds before next check
        await new Promise(resolve => setTimeout(resolve, 5000));
        attempts++;
      }

      if (!musicUrl) {
        throw new Error('Music generation timed out');
      }

      // Download and upload to GCS
      const musicResponse = await axios.get(musicUrl, {
        responseType: 'stream',
      });

      const tempFile = `/tmp/${uuidv4()}.mp3`;
      const writer = fs.createWriteStream(tempFile);
      musicResponse.data.pipe(writer);

      await new Promise<void>((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
      });

      const gcsPath = `audio/music/${uuidv4()}.mp3`;
      await storage.bucket(this.bucket).upload(tempFile, {
        destination: gcsPath,
        metadata: {
          contentType: 'audio/mpeg',
        },
      });

      fs.unlinkSync(tempFile);

      logger.info('Music generated and uploaded:', { path: gcsPath });
      return `gs://${this.bucket}/${gcsPath}`;
    } catch (error) {
      logger.error('Music generation failed:', error);
      throw error;
    }
  }

  async getVoices(): Promise<any[]> {
    try {
      const response = await axios.get(`${ELEVENLABS_API_URL}/voices`, {
        headers: {
          'xi-api-key': this.apiKey,
        },
      });

      return response.data.voices;
    } catch (error) {
      logger.error('Failed to fetch voices:', error);
      throw error;
    }
  }

  async processTextWithPauses(text: string): Promise<string> {
    // Convert pause markers to SSML or ElevenLabs format
    let processedText = text;
    
    // Replace pause markers with actual pauses
    processedText = processedText.replace(/\[PAUSE (\d+)s\]/g, (match, seconds) => {
      return `<break time="${seconds}s"/>`;
    });

    return processedText;
  }
}

export async function generateMeditationAudio(
  meditationId: string
): Promise<void> {
  const db = getDb();
  const elevenLabs = new ElevenLabsService();

  try {
    // Get meditation details
    const meditation = await db('meditations')
      .where({ id: meditationId })
      .first();

    if (!meditation) {
      throw new Error('Meditation not found');
    }

    // Get voice profile
    const voiceProfile = await db('voice_profiles')
      .where({ is_default: true })
      .first();

    if (!voiceProfile) {
      throw new Error('No default voice profile found');
    }

    // Create publish job
    const [publishJob] = await db('publish_jobs')
      .insert({
        meditation_id: meditationId,
        type: 'audio_generation',
        status: 'running',
        started_at: new Date(),
      })
      .returning('id');

    // Process script for pauses
    const processedScript = await elevenLabs.processTextWithPauses(
      meditation.script
    );

    // Generate narration
    const narrationPath = await elevenLabs.generateSpeech({
      text: processedScript,
      voiceId: voiceProfile.elevenlabs_voice_id,
      voiceSettings: voiceProfile.settings as VoiceSettings,
    });

    // Generate background music
    const theme = await db('themes')
      .where({ id: meditation.theme_id })
      .first();

    const musicPrompt = `Create calm, ambient meditation music. Style: peaceful and serene. Theme: ${theme.title}. Duration: ${meditation.duration_seconds} seconds.`;
    
    const musicPath = await elevenLabs.generateMusic({
      prompt: musicPrompt,
      duration_seconds: meditation.duration_seconds,
    });

    // Update publish job
    await db('publish_jobs')
      .where({ id: publishJob.id })
      .update({
        status: 'completed',
        completed_at: new Date(),
        result: {
          narration_path: narrationPath,
          music_path: musicPath,
        },
      });

    // Update meditation status
    await db('meditations')
      .where({ id: meditationId })
      .update({
        status: 'processing',
      });

    logger.info('Audio generation completed:', { meditationId });

    // Trigger mixing job
    await createAudioMixingJob(meditationId, narrationPath, musicPath);
  } catch (error) {
    logger.error('Audio generation failed:', error);
    
    // Update job as failed
    await db('publish_jobs')
      .where({ meditation_id: meditationId, type: 'audio_generation' })
      .update({
        status: 'failed',
        error_message: (error as Error).message,
      });

    throw error;
  }
}

async function createAudioMixingJob(
  meditationId: string,
  narrationPath: string,
  musicPath: string
): Promise<void> {
  const db = getDb();

  await db('publish_jobs').insert({
    meditation_id: meditationId,
    type: 'audio_mixing',
    status: 'pending',
    config: {
      narration_path: narrationPath,
      music_path: musicPath,
      music_volume_db: -8, // Duck music 8dB below narration
      target_lufs: -16, // Target loudness
    },
  });

  logger.info('Audio mixing job created:', { meditationId });
}