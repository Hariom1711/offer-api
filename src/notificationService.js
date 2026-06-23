const db = require('./db');

// Try importing firebase-admin if configured
let admin = null;
try {
  const serviceAccountPath = process.env.FCM_SERVICE_ACCOUNT_PATH || './firebase-service-account.json';
  const fs = require('fs');
  const path = require('path');
  const resolvedPath = path.resolve(serviceAccountPath);
  
  if (fs.existsSync(resolvedPath)) {
    admin = require('firebase-admin');
    const serviceAccount = require(resolvedPath);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
    console.log("Firebase Admin initialized successfully from service account file.");
  } else if (process.env.FCM_PROJECT_ID && process.env.FCM_CLIENT_EMAIL && process.env.FCM_PRIVATE_KEY) {
    admin = require('firebase-admin');
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FCM_PROJECT_ID,
        clientEmail: process.env.FCM_CLIENT_EMAIL,
        privateKey: process.env.FCM_PRIVATE_KEY.replace(/\\n/g, '\n')
      })
    });
    console.log("Firebase Admin initialized successfully from environment variables.");
  } else {
    console.log("Firebase Admin not initialized. Notifications will be logged and stored locally only.");
  }
} catch (error) {
  console.warn("Could not initialize Firebase Admin SDK. Falling back to local logging.", error.message);
}

/**
 * Triggers a notification for a user (saves to local database and sends FCM if configured)
 * @param {string} userId - Recipient user ID
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {Object} data - Key-value pair payload for screen navigation
 * @param {string} type - Notification type (e.g. OFFER_NEW, OFFER_ACCEPTED, etc.)
 */
async function sendNotification(userId, title, body, data = {}, type) {
  // 1. Save notification locally in DB for dashboard & app polling
  const notification = db.createNotification({
    userId,
    title,
    body,
    type,
    data,
  });

  console.log(`[Notification Created] To User: ${userId} | Title: "${title}" | Body: "${body}"`);
  console.log(`[Notification Payload] Type: ${type} | Data:`, data);

  // 2. Fetch registered FCM tokens for the user
  const tokens = db.getTokens(userId);
  if (tokens.length === 0) {
    console.log(`[FCM] No registered device tokens for user: ${userId}. Skipping push.`);
    return notification;
  }

  // 3. Send via FCM if initialized
  if (admin) {
    const payload = {
      notification: {
        title,
        body
      },
      data: {
        ...data,
        click_action: "FLUTTER_NOTIFICATION_CLICK", // Or Android equivalent
        type: type,
        timestamp: new Date().toISOString()
      }
    };

    const sendPromises = tokens.map(token => {
      return admin.messaging().send({
        token: token,
        notification: payload.notification,
        data: payload.data
      })
      .then(response => {
        console.log(`[FCM Success] Push sent to token starting with ${token.substring(0, 8)}... Result ID: ${response}`);
      })
      .catch(error => {
        console.error(`[FCM Error] Failed sending to token starting with ${token.substring(0, 8)}...:`, error.message);
      });
    });

    await Promise.all(sendPromises);
  } else {
    console.log(`[FCM Mock Push] Simulated push to ${tokens.length} registered device(s) for user: ${userId}`);
  }

  return notification;
}

module.exports = {
  sendNotification
};
