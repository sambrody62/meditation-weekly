import Bull from 'bull';
import { PubSub } from '@google-cloud/pubsub';
import { logger } from '../utils/logger';
import { getDb } from './database';
import { processLLMJob } from './vertexai';
import { generateMeditationAudio } from './elevenlabs';
import { processMixingJob, processHLSJob } from './audioProcessor';

const pubsub = new PubSub();
const TOPIC_NAME = process.env.PUBSUB_TOPIC || 'app-events';

// Create Bull queues for job processing
const llmQueue = new Bull('llm-jobs', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: true,
    removeOnFail: false,
  },
});

const audioQueue = new Bull('audio-jobs', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'exponential',
      delay: 10000,
    },
    removeOnComplete: true,
    removeOnFail: false,
  },
});

// Process LLM jobs
llmQueue.process(async (job) => {
  logger.info('Processing LLM job:', { jobId: job.data.jobId });
  await processLLMJob(job.data.jobId);
});

// Process audio generation jobs
audioQueue.process('generate', async (job) => {
  logger.info('Processing audio generation job:', { meditationId: job.data.meditationId });
  await generateMeditationAudio(job.data.meditationId);
});

// Process audio mixing jobs
audioQueue.process('mix', async (job) => {
  logger.info('Processing audio mixing job:', { jobId: job.data.jobId });
  await processMixingJob(job.data.jobId);
});

// Process HLS conversion jobs
audioQueue.process('hls', async (job) => {
  logger.info('Processing HLS job:', { jobId: job.data.jobId });
  await processHLSJob(job.data.jobId);
});

// Queue event handlers
llmQueue.on('completed', (job, result) => {
  logger.info('LLM job completed:', { jobId: job.data.jobId });
});

llmQueue.on('failed', (job, err) => {
  logger.error('LLM job failed:', { jobId: job.data.jobId, error: err.message });
});

audioQueue.on('completed', (job, result) => {
  logger.info('Audio job completed:', { jobId: job.data.jobId || job.data.meditationId });
});

audioQueue.on('failed', (job, err) => {
  logger.error('Audio job failed:', { jobId: job.data.jobId || job.data.meditationId, error: err.message });
});

export async function queueLLMJob(jobId: string): Promise<void> {
  await llmQueue.add({ jobId });
  logger.info('LLM job queued:', { jobId });
}

export async function queueAudioGeneration(meditationId: string): Promise<void> {
  await audioQueue.add('generate', { meditationId });
  logger.info('Audio generation job queued:', { meditationId });
}

export async function queueAudioMixing(jobId: string): Promise<void> {
  await audioQueue.add('mix', { jobId });
  logger.info('Audio mixing job queued:', { jobId });
}

export async function queueHLSConversion(jobId: string): Promise<void> {
  await audioQueue.add('hls', { jobId });
  logger.info('HLS conversion job queued:', { jobId });
}

// Pub/Sub message handler for Cloud Run Jobs
export async function handlePubSubMessage(message: any): Promise<void> {
  try {
    const data = JSON.parse(Buffer.from(message.data, 'base64').toString());
    logger.info('Received Pub/Sub message:', data);

    const db = getDb();

    switch (data.type) {
      case 'theme.generate':
        // Create LLM job for theme generation
        const [llmJob] = await db('llm_jobs')
          .insert({
            type: 'theme_generation',
            theme_id: data.themeId,
            status: 'pending',
          })
          .returning('id');
        
        await queueLLMJob(llmJob.id);
        break;

      case 'scripts.generate':
        // Create LLM jobs for all 7 meditations
        const meditations = await db('meditations')
          .where({ theme_id: data.themeId })
          .orderBy('day_number');

        for (const meditation of meditations) {
          const [scriptJob] = await db('llm_jobs')
            .insert({
              type: 'script_generation',
              theme_id: data.themeId,
              meditation_id: meditation.id,
              status: 'pending',
            })
            .returning('id');
          
          await queueLLMJob(scriptJob.id);
        }
        break;

      case 'audio.generate':
        await queueAudioGeneration(data.meditationId);
        break;

      case 'publish.execute':
        await executePublishJob(data.publishDate);
        break;

      default:
        logger.warn('Unknown message type:', data.type);
    }

    message.ack();
  } catch (error) {
    logger.error('Failed to process Pub/Sub message:', error);
    message.nack();
  }
}

async function executePublishJob(publishDate?: string): Promise<void> {
  const db = getDb();
  const today = publishDate ? new Date(publishDate) : new Date();
  today.setHours(5, 0, 0, 0); // 5:00 AM

  try {
    // Find meditations scheduled for today
    const meditations = await db('meditations')
      .where('scheduled_publish_at', '>=', today)
      .where('scheduled_publish_at', '<', new Date(today.getTime() + 24 * 60 * 60 * 1000))
      .where('status', 'ready')
      .update({
        published_at: new Date(),
        status: 'published',
      })
      .returning('*');

    logger.info('Published meditations:', { 
      count: meditations.length,
      date: today.toISOString() 
    });

    // Update theme status if all meditations are published
    if (meditations.length > 0) {
      const themeId = meditations[0].theme_id;
      const unpublished = await db('meditations')
        .where({ theme_id: themeId })
        .whereNull('published_at')
        .count('* as count')
        .first();

      if (unpublished?.count === 0) {
        await db('themes')
          .where({ id: themeId })
          .update({
            status: 'published',
            published_at: new Date(),
          });
        
        logger.info('Theme fully published:', { themeId });
      }
    }
  } catch (error) {
    logger.error('Publish job failed:', error);
    throw error;
  }
}

// Cloud Run Job entry point
export async function runJobProcessor(): Promise<void> {
  const jobType = process.env.JOB_TYPE;
  const jobData = process.env.JOB_DATA ? JSON.parse(process.env.JOB_DATA) : {};

  logger.info('Starting job processor:', { jobType, jobData });

  try {
    switch (jobType) {
      case 'llm':
        await processLLMJob(jobData.jobId);
        break;
      
      case 'audio_generate':
        await generateMeditationAudio(jobData.meditationId);
        break;
      
      case 'audio_mix':
        await processMixingJob(jobData.jobId);
        break;
      
      case 'audio_hls':
        await processHLSJob(jobData.jobId);
        break;
      
      case 'publish':
        await executePublishJob(jobData.publishDate);
        break;
      
      default:
        throw new Error(`Unknown job type: ${jobType}`);
    }

    logger.info('Job completed successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Job failed:', error);
    process.exit(1);
  }
}

// Initialize Pub/Sub subscription
export async function initializeJobProcessor(): Promise<void> {
  const subscription = pubsub.subscription(`${TOPIC_NAME}-sub`);

  // Check if subscription exists, create if not
  const [exists] = await subscription.exists();
  if (!exists) {
    await pubsub.topic(TOPIC_NAME).createSubscription(`${TOPIC_NAME}-sub`);
    logger.info('Created Pub/Sub subscription');
  }

  // Listen for messages
  subscription.on('message', handlePubSubMessage);
  subscription.on('error', (error) => {
    logger.error('Pub/Sub subscription error:', error);
  });

  logger.info('Job processor initialized');
}

// For Cloud Run Jobs
if (require.main === module) {
  runJobProcessor().catch((error) => {
    logger.error('Job processor error:', error);
    process.exit(1);
  });
}