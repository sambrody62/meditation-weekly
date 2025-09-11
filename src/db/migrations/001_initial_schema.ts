import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Users table
  await knex.schema.createTable('users', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('email').unique().notNullable();
    table.string('google_id').unique();
    table.string('name');
    table.string('avatar_url');
    table.enum('role', ['listener', 'admin']).defaultTo('listener');
    table.timestamp('last_login_at');
    table.timestamps(true, true);
    table.index('email');
    table.index('google_id');
  });

  // Themes table
  await knex.schema.createTable('themes', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('title').notNullable();
    table.text('description');
    table.date('week_start_date').notNullable();
    table.jsonb('prompt_config');
    table.enum('status', ['draft', 'generating', 'review', 'approved', 'published'])
      .defaultTo('draft');
    table.uuid('created_by').references('id').inTable('users');
    table.uuid('approved_by').references('id').inTable('users');
    table.timestamp('approved_at');
    table.timestamp('published_at');
    table.timestamps(true, true);
    table.index('week_start_date');
    table.index('status');
  });

  // Meditations table
  await knex.schema.createTable('meditations', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('theme_id').references('id').inTable('themes').onDelete('CASCADE');
    table.integer('day_number').notNullable(); // 1-7
    table.string('title').notNullable();
    table.text('script');
    table.integer('duration_seconds');
    table.string('audio_url');
    table.string('hls_url');
    table.text('transcript');
    table.enum('status', ['draft', 'generating', 'processing', 'ready', 'published'])
      .defaultTo('draft');
    table.timestamp('scheduled_publish_at');
    table.timestamp('published_at');
    table.timestamps(true, true);
    table.index(['theme_id', 'day_number']);
    table.index('scheduled_publish_at');
  });

  // Music Assets table
  await knex.schema.createTable('music_assets', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('name').notNullable();
    table.string('style');
    table.string('url');
    table.integer('duration_seconds');
    table.boolean('is_active').defaultTo(true);
    table.timestamps(true, true);
  });

  // Voice Profiles table
  await knex.schema.createTable('voice_profiles', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('name').notNullable();
    table.string('elevenlabs_voice_id');
    table.jsonb('settings');
    table.boolean('is_default').defaultTo(false);
    table.boolean('is_active').defaultTo(true);
    table.timestamps(true, true);
  });

  // LLM Jobs table
  await knex.schema.createTable('llm_jobs', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.enum('type', ['theme_generation', 'script_generation', 'script_rewrite']);
    table.uuid('theme_id').references('id').inTable('themes');
    table.uuid('meditation_id').references('id').inTable('meditations');
    table.jsonb('prompt');
    table.jsonb('response');
    table.enum('status', ['pending', 'running', 'completed', 'failed'])
      .defaultTo('pending');
    table.text('error_message');
    table.integer('retry_count').defaultTo(0);
    table.timestamps(true, true);
    table.index('status');
    table.index('theme_id');
  });

  // Publish Jobs table
  await knex.schema.createTable('publish_jobs', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('meditation_id').references('id').inTable('meditations');
    table.enum('type', ['audio_generation', 'audio_mixing', 'hls_conversion', 'publish']);
    table.enum('status', ['pending', 'running', 'completed', 'failed'])
      .defaultTo('pending');
    table.jsonb('config');
    table.jsonb('result');
    table.text('error_message');
    table.integer('retry_count').defaultTo(0);
    table.timestamp('started_at');
    table.timestamp('completed_at');
    table.timestamps(true, true);
    table.index('status');
    table.index('meditation_id');
  });

  // Reviews table
  await knex.schema.createTable('reviews', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('theme_id').references('id').inTable('themes');
    table.uuid('meditation_id').references('id').inTable('meditations');
    table.uuid('reviewer_id').references('id').inTable('users');
    table.enum('review_type', ['theme_approval', 'script_review', 'audio_review']);
    table.enum('decision', ['approved', 'rejected', 'needs_revision']);
    table.text('notes');
    table.jsonb('metadata');
    table.timestamps(true, true);
    table.index('theme_id');
    table.index('meditation_id');
    table.index('reviewer_id');
  });

  // Playback Events table
  await knex.schema.createTable('playback_events', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('user_id').references('id').inTable('users');
    table.uuid('meditation_id').references('id').inTable('meditations');
    table.enum('event_type', ['play', 'pause', 'resume', 'complete', 'skip']);
    table.integer('position_seconds');
    table.jsonb('metadata');
    table.string('ip_address');
    table.string('user_agent');
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.index('user_id');
    table.index('meditation_id');
    table.index('event_type');
    table.index('created_at');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('playback_events');
  await knex.schema.dropTableIfExists('reviews');
  await knex.schema.dropTableIfExists('publish_jobs');
  await knex.schema.dropTableIfExists('llm_jobs');
  await knex.schema.dropTableIfExists('voice_profiles');
  await knex.schema.dropTableIfExists('music_assets');
  await knex.schema.dropTableIfExists('meditations');
  await knex.schema.dropTableIfExists('themes');
  await knex.schema.dropTableIfExists('users');
}