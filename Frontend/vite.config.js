import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const { VITE_API_URL } = loadEnv(mode, process.cwd(), 'VITE_');
  const apiUrl = VITE_API_URL?.trim();
  if (mode === 'production' && !apiUrl) {
    throw new Error('Set VITE_API_URL to the deployed Flask HTTPS URL before building for production.');
  }
  if (mode === 'production' && !apiUrl.startsWith('https://')) {
    throw new Error('VITE_API_URL must use HTTPS for production deployments.');
  }
  if (mode === 'production' && /your-render-service|example\.com|<|>/.test(apiUrl.toLowerCase())) {
    throw new Error('VITE_API_URL still contains a template placeholder. Copy the real HTTPS service URL from the Render dashboard into Vercel, then redeploy.');
  }
  return { plugins: [react()] };
});
