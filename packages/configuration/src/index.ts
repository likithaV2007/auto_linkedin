export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Dev2LinkedInConfig {
  autoAnalyse: boolean;
  logLevel: LogLevel;
  defaultTone: 'professional' | 'storytelling' | 'technical';
}

export const CONFIG_SECTION = 'dev2linkedin';

export const DEFAULT_CONFIG: Dev2LinkedInConfig = {
  autoAnalyse: false,
  logLevel: 'info',
  defaultTone: 'professional',
};
