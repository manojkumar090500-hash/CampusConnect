import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const { VITE_API_URL } = loadEnv(mode, process.cwd(), 'VITE_');
  if (mode === 'production' && !VITE_API_URL?.trim()) {
    throw new Error('Set VITE_API_URL to the deployed Flask HTTPS URL before building for production.');
  }
  if (mode === 'production' && !VITE_API_URL.trim().startsWith('https://')) {
    throw new Error('VITE_API_URL must use HTTPS for production deployments.');
  }
  return { plugins: [react()] };
});
