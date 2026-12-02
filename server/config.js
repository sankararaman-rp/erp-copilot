// Central configuration. Values come from environment variables (see .env.example).
require('dotenv').config();

const config = {
  PORT: Number(process.env.PORT) || 3000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017',
  MONGODB_DB: process.env.MONGODB_DB || 'erp_copilot',
  JWT_SECRET: process.env.JWT_SECRET || 'change-me-in-dotenv',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  // RENDER_EXTERNAL_URL is set automatically by Render (e.g. https://your-app.onrender.com).
  APP_BASE_URL: (
    process.env.APP_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    `http://localhost:${Number(process.env.PORT) || 3000}`
  ).replace(/\/+$/, ''),
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  APPLE_CLIENT_ID: process.env.APPLE_CLIENT_ID || '',
  APPLE_TEAM_ID: process.env.APPLE_TEAM_ID || '',
  APPLE_KEY_ID: process.env.APPLE_KEY_ID || '',
  APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY || '',
  // Nova Live (AI answers) from an open-source LLM via any OpenAI-compatible endpoint.
  // Default: Groq's free tier running OpenAI's open-weight gpt-oss-120b (Apache 2.0). For Ollama on your own machine use
  // AI_BASE_URL=http://localhost:11434/v1, AI_MODEL=llama3.1 and no key.
  AI_BASE_URL: process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1',
  AI_API_KEY: process.env.AI_API_KEY || '',
  AI_MODEL: process.env.AI_MODEL || 'openai/gpt-oss-120b',
  // Live web search for current facts (weather, news, prices). auto = on for Groq gpt-oss models; on | off to force.
  AI_WEB_SEARCH: (process.env.AI_WEB_SEARCH || 'auto').toLowerCase(),
  // Lets visitors create their own account (always with the User role).
  ALLOW_SIGNUP: (process.env.ALLOW_SIGNUP || 'true') === 'true',
  // Temporary password an admin sets with "Reset password".
  RESET_PASSWORD: process.env.RESET_PASSWORD || 'Temp@1234',
};

if (config.JWT_SECRET === 'change-me-in-dotenv') {
  console.warn('[config] JWT_SECRET is not set. Set a long random value in .env before deploying.');
}

module.exports = config;
