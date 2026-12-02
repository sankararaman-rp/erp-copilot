// Central configuration. Values come from environment variables (see .env.example).
require('dotenv').config();

const config = {
  PORT: Number(process.env.PORT) || 3000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017',
  MONGODB_DB: process.env.MONGODB_DB || 'erp_copilot',
  JWT_SECRET: process.env.JWT_SECRET || 'change-me-in-dotenv',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  // RENDER_EXTERNAL_URL is set automatically by Render (e.g. https://your-app.onrender.com).
  APP_BASE_URL: (process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${Number(process.env.PORT) || 3000}`).replace(/\/+$/, ''),
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  APPLE_CLIENT_ID: process.env.APPLE_CLIENT_ID || '',
  APPLE_TEAM_ID: process.env.APPLE_TEAM_ID || '',
  APPLE_KEY_ID: process.env.APPLE_KEY_ID || '',
  APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY || '',
  // Lets visitors create their own account (always with the User role).
  ALLOW_SIGNUP: (process.env.ALLOW_SIGNUP || 'true') === 'true',
  // Temporary password an admin sets with "Reset password".
  RESET_PASSWORD: process.env.RESET_PASSWORD || 'Temp@1234',
};

if (config.JWT_SECRET === 'change-me-in-dotenv') {
  console.warn('[config] JWT_SECRET is not set. Set a long random value in .env before deploying.');
}

module.exports = config;
