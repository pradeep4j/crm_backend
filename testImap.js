import { ImapFlow } from 'imapflow';
import 'dotenv/config'; // Ensures your .env file is loaded

const testConnection = async () => {
  // Initialize the client
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: {
      user: process.env.GMAIL_ADDRESS, // Your personal testing email
      pass: process.env.GMAIL_APP_PASSWORD, // The 16-character app password (no spaces)
    },
    logger: false,
  });

  try {
    console.log('🔄 Attempting to connect to Gmail...');
    await client.connect();
    console.log('✅ Connection successful! IMAP is working perfectly.');
    
    // Quick test: Check the inbox status
    const lock = await client.getMailboxLock('INBOX');
    try {
      console.log(`📬 Total messages sitting in your INBOX right now: ${client.mailbox.exists}`);
    } finally {
      lock.release();
    }
  } catch (error) {
    console.error('❌ Connection failed:', error.message);
  } finally {
    // Always close the connection safely
    await client.logout();
    console.log('🔌 Disconnected.');
  }
};

testConnection();