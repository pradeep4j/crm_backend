console.log("SERVER FILE LOADED");
import express from "express";
import "dotenv/config";
import { initializeRedis } from "./config/redis.js";
import mongoose from "mongoose";
import cors from 'cors';
import cookieParser from "cookie-parser";
import session from 'express-session';

// Route Imports
import authRouter from './routes/authRoute.js';
import userRouter from './routes/userRoute.js';
import orderRouter from './routes/order.routes.js';
import fanRouter from './routes/fanRoutes.js';
import fanOverviewRoutes from './routes/fanOverviewRoutes.js';
import importRouter from './routes/importRoute.js';
import dashboardRoutes from './routes/dashboardRoute.js';
import integrateRoutes from './routes/integrationRoute.js';
import metaRoute from './routes/integrations/meta.routes.js';
import whatsappRoute from './routes/integrations/whatsapp.routes.js';
import campaignRoute from './modules/campaign/index.js';
import tagRoutes from './routes/tag.routes.js';
import organizationRoutes from './routes/organization.routes.js'
import formRoutes from './routes/form.routes.js';
import commsRoutes from './modules/communications/masterComms.routes.js';
import justCallWebhookRouter from './modules/communications/justcall.webhook.routes.js';
import missingDataCampaignRoute from './modules/missingCampaign/routes/missingDataCampaign.route.js';

import { handleGoogleFormsWebhook } from "./routes/webhooks/google.webhook.js";
import { handleEventbriteWebhook } from "./routes/webhooks/eventbrite.webhook.js";

// import { startPlatformTokenWorker } from "./workers/platformToken.worker.js";
import { startScheduler } from "./workers/scheduler.js";
import { verifyWhatsappWebhook } from "./controllers/meta.controller.js";
import { handleWhatsAppWebhook } from "./modules/communications/controllers/whatsapp.webhook.controller.js";

const app = express();

// 1. GLOBAL MIDDLEWARES
app.use(cookieParser());
app.use(cors({
  origin: process.env.FRONTEND_URL, 
  credentials: true,               
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-organization-id']
}));
// app.use(express.json()); 
// server.js — replaces the plain express.json() line
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf; // Buffer — crypto.createHmac handles it natively
  }
}));
app.use(session({
  name: 'crm_session',
  secret: process.env.SESSION_SECRET || 'dev-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: false,     
    sameSite: 'lax'
  }
}));

app.use((req,res,next)=>{
  console.log("INCOMING:", req.method, req.originalUrl);
  next();
});

// 2. REGISTER ALL ROUTES
// Meta route must be registered before the server starts listening
app.use('/api/meta/webhook', (req, res, next) => {
  console.log('RAW HIT:', req.method, req.headers['content-type'], JSON.stringify(req.body));
  next();
});
app.use("/webhook/meta/whatsapp", verifyWhatsappWebhook);

app.use('/webhook/forms-response', handleGoogleFormsWebhook);
app.use('/webhook/eventbrite', handleEventbriteWebhook);
app.use('/webhook/justcall', justCallWebhookRouter);
// app.use('/webhook/whatsapp', express.urlencoded({ extended: false }));
// app.post('/webhook/whatsapp', handleWhatsAppWebhook);

// server.js — add this middleware BEFORE the route

app.use('/api/webhook/whatsapp', 
  express.urlencoded({ 
    extended: false,
    verify: (req, _res, buf, encoding) => {
      // Capture raw body BEFORE parsing
      req.rawBody = buf.toString(encoding || 'utf8');
    }
  })
);
app.post('/api/webhook/whatsapp', handleWhatsAppWebhook);

app.use("/api/meta", metaRoute);
app.use("/api/whatsapp", whatsappRoute);
app.use("/api/auth", authRouter);
app.use("/api/user", userRouter);
app.use("/api/orders", orderRouter);
app.use("/api/organizers/:organizationId/fans", fanRouter);
app.use("/api/fans/overview", fanOverviewRoutes);
app.use("/api/import", importRouter);
app.use('/api/dashboard', dashboardRoutes);
app.use("/api/integrations", integrateRoutes);
app.use("/api/campaigns", campaignRoute);
app.use("/api/tags", tagRoutes);
app.use("/api/organizations", organizationRoutes);
app.use("/api/forms", formRoutes);
app.use("/api/communications", commsRoutes);
app.use("/api/missing-campaign", missingDataCampaignRoute);

// 3. STARTUP SEQUENCE
const startServer = async () => {
  try {
    // Connect Mongo
    await mongoose.connect(process.env.MONGO_URI);
    console.log("[SERVER] Mongo connected");
    
    // Start workers & Redis
    // Start Redis FIRST and WAIT
    await initializeRedis();
    console.log("[SERVER] Redis ready");

    // Now safe to start workers
    // startPlatformTokenWorker();

    // Now safe to use BullMQ
    // await startScheduler();
    console.log('Scheduler started');

    // Start Server ONLY after DB connections AND routes are loaded
    app.listen(9000, () => {
      console.log("[SERVER] App is running on port 9000");
    });

  } catch (error) {
    console.log(`[SERVER] Error during startup ===> ${error}`);
    process.exit(1);
  }
};

startServer();