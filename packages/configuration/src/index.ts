export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const SUPPORTED_LINKEDIN_API_VERSION = '202610';
export const DEFAULT_LINKEDIN_CLIENT_ID = '77k8bb71e75o8y';
export const DEFAULT_OAUTH_BACKEND_URL = 'https://dev2share-oauth-backend.onrender.com';

export interface Dev2LinkedInConfig {
  autoAnalyse: boolean;
  logLevel: LogLevel;
  defaultTone: 'professional' | 'storytelling' | 'technical';
  linkedinApiVersion: string;
}

export const CONFIG_SECTION = 'dev2linkedin';

export const DEFAULT_CONFIG: Dev2LinkedInConfig = {
  autoAnalyse: false,
  logLevel: 'info',
  defaultTone: 'professional',
  linkedinApiVersion: SUPPORTED_LINKEDIN_API_VERSION,
};
