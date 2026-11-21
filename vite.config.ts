import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');

    return {
        plugins: [react()],
        server: {
            host: '0.0.0.0',
            port: 3000,
            allowedHosts: true
        },
        define: {
            // Accept either VITE_GEMINI_API_KEY or GEMINI_API_KEY from .env.local.
            'import.meta.env.VITE_GEMINI_API_KEY': JSON.stringify(env.VITE_GEMINI_API_KEY || env.GEMINI_API_KEY || '')
        }
    };
});
