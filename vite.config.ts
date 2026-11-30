import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        // Tesseract uses the original language filename from a local directory.
        assetFileNames: asset => asset.name === 'por.traineddata.gz'
          ? 'assets/por.traineddata.gz'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
