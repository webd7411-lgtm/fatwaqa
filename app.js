'use strict';

/**
 * cPanel / Phusion Passenger ke liye entry point.
 *
 * cPanel → Setup Node.js App → "Application startup file" mein `app.js` likhein.
 *
 * Passenger PORT env mein unix socket ka path deta hai; hum usi par listen karte hain.
 * Local par chalane ke liye:  node app.js  (default 127.0.0.1:8080)
 */

const { startServer } = require('./server');

process.on('uncaughtException', (err) => console.error('uncaughtException:', err));
process.on('unhandledRejection', (err) => console.error('unhandledRejection:', err));

startServer({
  port: process.env.PORT || 8080,
  host: process.env.HOST || '0.0.0.0',
}).catch((err) => {
  console.error('Server start nahi hua:', err);
  process.exit(1);
});
