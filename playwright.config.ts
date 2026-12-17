import crypto from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

function generarSecretoEfimero(): string {
  return crypto.randomBytes(16).toString('hex');
}

const baristaPassword = (process.env.BARISTA_PASSWORD ||= generarSecretoEfimero());
const adminPassword = (process.env.ADMIN_PASSWORD ||= generarSecretoEfimero());
const dbPassword = (process.env.DB_PASSWORD ||= generarSecretoEfimero());
const sessionSecret = (process.env.SESSION_SECRET ||= generarSecretoEfimero());

const PUERTO_E2E = '3100';
const BASE_URL_E2E = `http://127.0.0.1:${PUERTO_E2E}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: BASE_URL_E2E,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm start',
    url: `${BASE_URL_E2E}/api/salud`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'test',
      PORT: PUERTO_E2E,
      DB_HOST: 'localhost',
      DB_PORT: '5432',
      DB_NAME: 'origen_test',
      DB_USER: 'origen_app',
      DB_PASSWORD: dbPassword,
      SESSION_SECRET: sessionSecret,
      ADMIN_PASSWORD: adminPassword,
      BARISTA_PASSWORD: baristaPassword,
    },
  },
});
