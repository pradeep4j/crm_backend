import winston from 'winston';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Create logs directory if it doesn't exist
const logsDir = path.join(__dirname, '../../logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Define log levels
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  verbose: 4,
  debug: 5,
  silly: 6
};

// Define colors for each level
const colors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'magenta',
  verbose: 'cyan',
  debug: 'blue',
  silly: 'gray'
};

// Tell winston about the colors
winston.addColors(colors);

// Define log format
const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json()
);

// Console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: true }),
  winston.format.timestamp({ format: 'HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    let msg = `${timestamp} [${level}]: ${message}`;
    if (Object.keys(meta).length > 0) {
      msg += ` ${JSON.stringify(meta)}`;
    }
    return msg;
  })
);

// Define transports
const transports = [];

// Console transport (always enabled in development)
if (process.env.NODE_ENV !== 'production') {
  transports.push(
    new winston.transports.Console({
      format: consoleFormat,
      level: 'debug'
    })
  );
}

// File transports
transports.push(
  // Error logs
  new winston.transports.File({
    filename: path.join(logsDir, 'error.log'),
    level: 'error',
    format: logFormat,
    maxsize: 5242880, // 5MB
    maxFiles: 5
  }),
  
  // Combined logs
  new winston.transports.File({
    filename: path.join(logsDir, 'combined.log'),
    format: logFormat,
    maxsize: 5242880, // 5MB
    maxFiles: 5
  })
);

// Add daily rotate file transport in production
if (process.env.NODE_ENV === 'production') {
  const DailyRotateFile = (await import('winston-daily-rotate-file')).default;
  
  transports.push(
    new DailyRotateFile({
      filename: path.join(logsDir, 'application-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '14d',
      format: logFormat
    })
  );
}

// Create the logger
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  levels,
  format: logFormat,
  transports,
  exitOnError: false
});

// Create stream for Morgan HTTP logging
logger.stream = {
  write: (message) => {
    logger.http(message.trim());
  }
};

// Custom logging methods
logger.logRequest = (req, res, responseTime) => {
  const { method, originalUrl, ip, headers } = req;
  const { statusCode } = res;
  
  const logData = {
    method,
    url: originalUrl,
    status: statusCode,
    responseTime: `${responseTime}ms`,
    ip: ip || req.connection.remoteAddress,
    userAgent: headers['user-agent']
  };

  if (req.user) {
    logData.userId = req.user.id;
    logData.userRole = req.user.role;
  }

  if (statusCode >= 400) {
    logger.warn('HTTP Request', logData);
  } else {
    logger.http('HTTP Request', logData);
  }
};

logger.logError = (error, req = null) => {
  const errorData = {
    message: error.message,
    stack: error.stack,
    code: error.code || error.statusCode
  };

  if (req) {
    errorData.method = req.method;
    errorData.url = req.originalUrl;
    errorData.ip = req.ip || req.connection.remoteAddress;
    if (req.user) {
      errorData.userId = req.user.id;
    }
    if (req.body && Object.keys(req.body).length > 0) {
      errorData.body = req.body;
    }
  }

  logger.error('Application Error', errorData);
};

logger.logDatabaseQuery = (query, duration) => {
  if (process.env.LOG_DB_QUERIES === 'true') {
    logger.debug('Database Query', {
      query: query.substring(0, 200), // Truncate long queries
      duration: `${duration}ms`
    });
  }
};

logger.logPayment = (type, data) => {
  logger.info(`Payment ${type}`, {
    ...data,
    timestamp: new Date().toISOString()
  });
};

logger.logSecurity = (event, data) => {
  logger.warn(`Security Event: ${event}`, {
    ...data,
    timestamp: new Date().toISOString()
  });
};

logger.logAudit = (action, user, data) => {
  logger.info('Audit Log', {
    action,
    userId: user.id,
    userEmail: user.email,
    userRole: user.role,
    data,
    timestamp: new Date().toISOString()
  });
};

// Performance logging
logger.logPerformance = (operation, duration, metadata = {}) => {
  const logData = {
    operation,
    duration: `${duration}ms`,
    ...metadata
  };

  if (duration > 1000) {
    logger.warn('Slow Operation', logData);
  } else {
    logger.verbose('Performance', logData);
  }
};

// API logging
logger.logAPICall = (service, endpoint, response, duration) => {
  logger.info('External API Call', {
    service,
    endpoint,
    status: response?.status,
    duration: `${duration}ms`
  });
};

// Email/SMS logging
logger.logCommunication = (type, recipient, subject, status) => {
  logger.info(`${type} Communication`, {
    recipient,
    subject,
    status,
    timestamp: new Date().toISOString()
  });
};

// Cron job logging
logger.logCronJob = (jobName, status, details = {}) => {
  logger.info('Cron Job', {
    job: jobName,
    status,
    ...details,
    timestamp: new Date().toISOString()
  });
};

// Cache logging
logger.logCache = (action, key, hit = null) => {
  logger.debug('Cache Operation', {
    action,
    key,
    hit,
    timestamp: new Date().toISOString()
  });
};

// Note: Winston logger already has a child() method built-in
// No need to override it - just use the native winston child logger functionality

// Export logger instance
export default logger;

// Export specific loggers for different modules
export const dbLogger = logger.child({ module: 'database' });
export const authLogger = logger.child({ module: 'auth' });
export const paymentLogger = logger.child({ module: 'payment' });
export const emailLogger = logger.child({ module: 'email' });
export const smsLogger = logger.child({ module: 'sms' });
export const apiLogger = logger.child({ module: 'api' });
export const cronLogger = logger.child({ module: 'cron' });
export const cacheLogger = logger.child({ module: 'cache' });