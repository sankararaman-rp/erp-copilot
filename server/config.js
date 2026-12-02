// Central configuration. Values come from environment variables (see .env.example).
require('dotenv').config();

const config = {
  PORT: Number(process.env.PORT) || 3000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017',
  MONGODB_DB: process.env.MONGODB_DB || 'erp_copilot',
  JWT_SECRET: process.env.JWT_SECRET || 'change-me-in-dotenv',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  // Simulated Google/Apple sign-in for testing. Set to "false" in production.
  DEMO_SSO: (process.env.DEMO_SSO || 'true') === 'true',
    // Lets visitors create their own account (always with the User role).
  ALLOW_SIGNUP: (process.env.ALLOW_SIGNUP || 'true') === 'true',
  // Temporary password an admin sets with "Reset password".
  RESET_PASSWORD: process.env.RESET_PASSWORD || 'Temp@1234',
};

if (config.JWT_SECRET === 'change-me-in-dotenv') {
  console.warn('[config] JWT_SECRET is not set. Set a long random value in .env before deploying.');
}

module.exports = config;
