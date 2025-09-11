import { VertexAI, HarmCategory, HarmBlockThreshold } from '@google-cloud/vertexai';
import { logger } from '../utils/logger';
import { getDb } from './database';

const vertexAI = new VertexAI({
  project: process.env.GCP_PROJECT_ID || 'zenlife-meditation',
  location: process.env.GCP_REGION || 'us-central1',
});

const model = vertexAI.getGenerativeModel({
  model: 'gemini-1.5-flash',
  generationConfig: {
    maxOutputTokens: 8192,
    temperature: 0.9,
    topP: 0.95,
  },
  safetySettings: [
    {
      category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
      threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
    },
    {
      category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
      threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
    },
    {
      category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
      threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
    },
    {
      category: HarmCategory.HARM_CATEGORY_HARASSMENT,
      threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
    },
  ],
});

export interface ThemeGenerationResult {
  title: string;
  description: string;
  weekIntention: string;
  dailyFocus: string[];
}

export interface ScriptGenerationResult {
  title: string;
  script: string;
  durationMinutes: number;
  musicStyle: string;
  voiceTone: string;
}

export async function generateWeeklyTheme(
  weekStartDate: Date,
  previousThemes: string[] = []
): Promise<ThemeGenerationResult> {
  const prompt = `You are a meditation content creator for a weekly meditation app. 
  Generate a unique meditation theme for the week starting ${weekStartDate.toDateString()}.
  
  Previous themes to avoid repetition: ${previousThemes.join(', ')}
  
  Create a theme that is:
  - Relevant to the season and time of year
  - Accessible to beginners and experienced practitioners
  - Focused on practical mindfulness and wellness
  - Positive and uplifting
  
  Provide the response in JSON format:
  {
    "title": "Week theme title (3-5 words)",
    "description": "2-3 sentence description of the theme",
    "weekIntention": "A guiding intention for the week",
    "dailyFocus": [
      "Monday: specific focus",
      "Tuesday: specific focus",
      "Wednesday: specific focus",
      "Thursday: specific focus",
      "Friday: specific focus",
      "Saturday: specific focus",
      "Sunday: specific focus"
    ]
  }`;

  try {
    const result = await model.generateContent(prompt);
    const response = result.response;
    const text = response.candidates?.[0]?.content?.parts?.[0]?.text || '';
    
    // Parse JSON from response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No JSON found in response');
    }
    
    const themeData = JSON.parse(jsonMatch[0]) as ThemeGenerationResult;
    
    logger.info('Generated weekly theme:', { title: themeData.title });
    return themeData;
  } catch (error) {
    logger.error('Theme generation failed:', error);
    throw error;
  }
}

export async function generateMeditationScript(
  dayNumber: number,
  dayFocus: string,
  themeTitle: string,
  themeDescription: string
): Promise<ScriptGenerationResult> {
  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dayName = dayNames[dayNumber - 1];
  
  const prompt = `You are creating a guided meditation script for ${dayName}.
  
  Week Theme: ${themeTitle}
  Theme Description: ${themeDescription}
  Today's Focus: ${dayFocus}
  
  Create a 10-15 minute guided meditation script that:
  - Begins with settling and breath awareness (2-3 minutes)
  - Develops the day's focus through guided imagery or contemplation (7-10 minutes)
  - Ends with integration and return to awareness (2-3 minutes)
  - Uses calming, inclusive language
  - Includes appropriate pauses (marked as [PAUSE 5s], [PAUSE 10s], etc.)
  - Is suitable for audio narration
  
  Provide the response in JSON format:
  {
    "title": "Meditation title for this day",
    "script": "Complete meditation script with pause markers",
    "durationMinutes": 12,
    "musicStyle": "ambient/peaceful/nature/cosmic",
    "voiceTone": "calm/soothing/warm/gentle"
  }`;

  try {
    const result = await model.generateContent(prompt);
    const response = result.response;
    const text = response.candidates?.[0]?.content?.parts?.[0]?.text || '';
    
    // Parse JSON from response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No JSON found in response');
    }
    
    const scriptData = JSON.parse(jsonMatch[0]) as ScriptGenerationResult;
    
    logger.info('Generated meditation script:', { 
      day: dayName, 
      title: scriptData.title,
      duration: scriptData.durationMinutes 
    });
    
    return scriptData;
  } catch (error) {
    logger.error('Script generation failed:', error);
    throw error;
  }
}

export async function rewriteMeditationScript(
  originalScript: string,
  feedback: string
): Promise<string> {
  const prompt = `Please rewrite this meditation script based on the following feedback.
  
  Original Script:
  ${originalScript}
  
  Feedback:
  ${feedback}
  
  Provide an improved version that addresses the feedback while maintaining:
  - The same general structure and duration
  - Appropriate pause markers
  - Calming, professional tone
  - Clear guidance for practitioners
  
  Return only the revised script text.`;

  try {
    const result = await model.generateContent(prompt);
    const response = result.response;
    const revisedScript = response.candidates?.[0]?.content?.parts?.[0]?.text || '';
    
    logger.info('Script rewritten based on feedback');
    return revisedScript;
  } catch (error) {
    logger.error('Script rewrite failed:', error);
    throw error;
  }
}

export async function createLLMJob(
  type: 'theme_generation' | 'script_generation' | 'script_rewrite',
  themeId?: string,
  meditationId?: string,
  prompt?: any
): Promise<string> {
  const db = getDb();
  
  const [job] = await db('llm_jobs')
    .insert({
      type,
      theme_id: themeId,
      meditation_id: meditationId,
      prompt,
      status: 'pending',
    })
    .returning('id');
  
  return job.id;
}

export async function processLLMJob(jobId: string): Promise<void> {
  const db = getDb();
  
  try {
    // Get job details
    const job = await db('llm_jobs').where({ id: jobId }).first();
    if (!job) {
      throw new Error('Job not found');
    }
    
    // Update status to running
    await db('llm_jobs')
      .where({ id: jobId })
      .update({ status: 'running' });
    
    let result: any;
    
    switch (job.type) {
      case 'theme_generation':
        const theme = await db('themes').where({ id: job.theme_id }).first();
        const previousThemes = await db('themes')
          .where('created_at', '<', theme.created_at)
          .orderBy('created_at', 'desc')
          .limit(10)
          .pluck('title');
        
        result = await generateWeeklyTheme(
          new Date(theme.week_start_date),
          previousThemes
        );
        
        // Update theme with generated content
        await db('themes')
          .where({ id: job.theme_id })
          .update({
            title: result.title,
            description: result.description,
            prompt_config: result,
            status: 'review',
          });
        break;
      
      case 'script_generation':
        const meditation = await db('meditations')
          .where({ id: job.meditation_id })
          .first();
        const meditationTheme = await db('themes')
          .where({ id: meditation.theme_id })
          .first();
        
        const promptConfig = meditationTheme.prompt_config as any;
        const dayFocus = promptConfig.dailyFocus[meditation.day_number - 1];
        
        result = await generateMeditationScript(
          meditation.day_number,
          dayFocus,
          meditationTheme.title,
          meditationTheme.description
        );
        
        // Update meditation with generated script
        await db('meditations')
          .where({ id: job.meditation_id })
          .update({
            title: result.title,
            script: result.script,
            duration_seconds: result.durationMinutes * 60,
            status: 'generating',
          });
        break;
      
      case 'script_rewrite':
        const rewriteMeditation = await db('meditations')
          .where({ id: job.meditation_id })
          .first();
        
        result = await rewriteMeditationScript(
          rewriteMeditation.script,
          job.prompt.feedback
        );
        
        // Update meditation with revised script
        await db('meditations')
          .where({ id: job.meditation_id })
          .update({
            script: result,
            status: 'generating',
          });
        break;
    }
    
    // Update job as completed
    await db('llm_jobs')
      .where({ id: jobId })
      .update({
        status: 'completed',
        response: result,
      });
    
  } catch (error) {
    logger.error('LLM job processing failed:', error);
    
    // Update job as failed
    await db('llm_jobs')
      .where({ id: jobId })
      .update({
        status: 'failed',
        error_message: (error as Error).message,
        retry_count: db.raw('retry_count + 1'),
      });
    
    throw error;
  }
}