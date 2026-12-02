import 'dotenv/config';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'; 

import { config } from './config';
import { createApp } from './app';
import { pool } from './db/pool';

const server = createApp().listen(config.PORT, () => {
  console.log(`Chat backend listening on :${config.PORT}`);
});

const shutdown = (): void => {
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);