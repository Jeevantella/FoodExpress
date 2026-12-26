import http from 'http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { seedDatabase } from './config/seed.js';
import { generalApiLimiter } from './middleware/rateLimiter.js';
import { errorHandler } from './middleware/errorHandler.js';
import { initSocketServer } from './services/socketService.js';
import { processPendingQueue } from './services/peakLoadService.js';
import { stepAllActiveSimulatedGps } from './services/deliveryAssignmentService.js';

import authRoutes from './routes/authRoutes.js';
import customerRoutes from './routes/customerRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import trackingRoutes from './routes/trackingRoutes.js';

// Initialize SQLite schema & seed initial demo dataset if empty
const seedStatus = seedDatabase();
console.log(`[Database] ${seedStatus.message}`);

const app = express();
const httpServer = http.createServer(app);
initSocketServer(httpServer);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use('/api', generalApiLimiter);

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'FoodExpress API',
    env: env.nodeEnv,
    brevoConfigured: Boolean(env.brevo.apiKey && env.brevo.senderEmail),
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api', customerRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/tracking', trackingRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

app.use(errorHandler);

// Background workers: FCFS pending queue retry + simulated live GPS step
setInterval(() => {
  try {
    processPendingQueue();
  } catch (err) {
    console.error('[QueueWorker]', err.message);
  }
}, 15000);

setInterval(() => {
  try {
    stepAllActiveSimulatedGps();
  } catch (err) {
    console.error('[GpsSimWorker]', err.message);
  }
}, 8000);

httpServer.listen(env.port, () => {
  console.log(`FoodExpress backend running on http://localhost:${env.port}`);
});
