import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

export async function fetchUnreadEmails() {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: {
      user: process.env.GMAIL_ADDRESS,
      pass: process.env.GMAIL_APP_PASSWORD
    },
    logger: false
  });

  client.on("error", (err) => {
    console.error("IMAP ERROR:", err.message);
  });

  await client.connect();
  console.log("Connected");

  const lock = await client.getMailboxLock("INBOX");
  console.log("locked");

  try {
    const messages = [];
    let processed = 0;
    const MAX_EMAILS = 10;
    const uidsToMarkSeen = [];

    try {
      for await (let msg of client.fetch({ seen: false }, {
        envelope: true,
        source: true,
        flags: true
      })) {

        if (processed >= MAX_EMAILS) break;

        const subject = msg.envelope?.subject || "";
        // console.log("Subject: ", subject);

        if (!subject.toLowerCase().startsWith("lead_test")) {
          continue;
        }

        const parsed = await simpleParser(msg.source);

        messages.push({
          messageId: parsed.messageId,
          from: parsed.from?.value?.[0]?.address,
          subject: parsed.subject,
          text: parsed.text || parsed.html
        });

        uidsToMarkSeen.push(msg.uid);
        processed++;
        console.log(messages);
      }

    } catch (fetchErr) {
      console.error("💥 FETCH LOOP ERROR:", fetchErr.message);
    }

    
    if (uidsToMarkSeen.length) {
        await client.messageFlagsAdd(uidsToMarkSeen, ['\\Seen']);
    }

    console.log("Returning:", messages);
    return messages;

  } finally {
    lock.release();
    await client.logout();
  }
}