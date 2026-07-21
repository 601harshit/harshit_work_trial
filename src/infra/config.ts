import * as dotenv from 'dotenv';
dotenv.config();

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name} (see .env.example)`);
  return v;
}

export const config = {
  sap: {
    get baseUrl() { return required('SAP_BASE_URL'); },
    get username() { return required('SAP_USERNAME'); },
    get password() { return required('SAP_PASSWORD'); },
    // Optional: app intent hash to deep-link into after login, bypassing the
    // flaky #Shell-home boot (e.g. "PurchaseRequisition-maintain").
    landingHash: process.env.SAP_LANDING_HASH || undefined,
  },
  browserbase: {
    get apiKey() { return required('BROWSERBASE_API_KEY'); },
    get projectId() { return required('BROWSERBASE_PROJECT_ID'); },
    available: () => !!process.env.BROWSERBASE_API_KEY && !!process.env.BROWSERBASE_PROJECT_ID,
  },
  gemini: {
    get apiKey() { return required('GEMINI_API_KEY'); },
    model: process.env.GEMINI_MODEL ?? 'gemini-2.5-pro',
  },
  outputDir: 'output',
};
