import readline from 'node:readline';
import { stdin as input, stdout as output } from 'node:process';
import bcrypt from 'bcryptjs';
import { db, initializeSchema } from '../config/db.js';
import { isStrongPassword, isValidEmail, isValidMobile, sanitizeText } from '../middleware/validate.js';

function createLineReader() {
  const rl = readline.createInterface({ input, output });
  const queue = [];
  let waiting = null;
  let closed = false;

  rl.on('line', (line) => {
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(line);
    } else {
      queue.push(line);
    }
  });

  rl.on('close', () => {
    closed = true;
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve('');
    }
  });

  const ask = async (promptText) => {
    output.write(promptText);
    if (queue.length > 0) return queue.shift();
    if (closed) return '';
    return new Promise((resolve) => {
      waiting = resolve;
    });
  };

  return { ask, close: () => rl.close() };
}

async function promptHiddenPassword(promptText) {
  return new Promise((resolve) => {
    output.write(promptText);
    let value = '';
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');

    const onData = (ch) => {
      for (const char of ch) {
        if (char === '\r' || char === '\n') {
          input.setRawMode(Boolean(wasRaw));
          input.pause();
          input.removeListener('data', onData);
          output.write('\n');
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          input.setRawMode(Boolean(wasRaw));
          output.write('\n');
          process.exit(130);
        }
        if (char === '\u0008' || char === '\u007f') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            output.write('\b \b');
          }
        } else if (char >= ' ') {
          value += char;
          output.write('*');
        }
      }
    };

    input.on('data', onData);
  });
}

async function main() {
  initializeSchema();

  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : '';
  };

  let fullName = sanitizeText(getArg('--name'), 100);
  let email = sanitizeText(getArg('--email'), 120).toLowerCase();
  let mobile = sanitizeText(getArg('--mobile'), 15);
  let password = getArg('--password') || '';

  if (!fullName || !email || !mobile || !password) {
    const reader = createLineReader();
    try {
      console.log('\n=== FoodExpress Secure Administrator Setup ===');
      if (!fullName) fullName = sanitizeText(await reader.ask('Admin Full Name: '), 100);
      if (!email) email = sanitizeText(await reader.ask('Admin Email (for Brevo OTP): '), 120).toLowerCase();
      if (!mobile) mobile = sanitizeText(await reader.ask('Admin Mobile (10 digits): '), 15);

      if (!password && !input.isTTY) {
        password = await reader.ask('Admin Password (min 6 chars): ');
        const confirm = await reader.ask('Confirm Admin Password: ');
        if (password !== confirm) {
          console.error('\nError: Password and confirm password do not match.');
          process.exit(1);
        }
      }
    } finally {
      reader.close();
    }

    if (!password && input.isTTY) {
      password = await promptHiddenPassword('Admin Password (min 6 chars): ');
      const confirm = await promptHiddenPassword('Confirm Admin Password: ');
      if (password !== confirm) {
        console.error('\nError: Password and confirm password do not match.');
        process.exit(1);
      }
    }
  }

  if (!fullName || fullName.length < 2) {
    console.error('Error: Full name must be at least 2 characters.');
    process.exit(1);
  }
  if (!isValidEmail(email)) {
    console.error('Error: Invalid email address.');
    process.exit(1);
  }
  if (!isValidMobile(mobile)) {
    console.error('Error: Invalid 10-digit Indian mobile number.');
    process.exit(1);
  }
  if (!isStrongPassword(password)) {
    console.error('Error: Password must be at least 6 characters.');
    process.exit(1);
  }

  const hash = await bcrypt.hash(password, 12);
  const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email);

  if (existing) {
    db.prepare(
      `UPDATE users SET full_name = ?, mobile = ?, password_hash = ?, role = 'admin', is_verified = 1, is_active = 1, token_version = token_version + 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(fullName, mobile, hash, existing.id);
    db.prepare(`INSERT OR IGNORE INTO admins (user_id, title, permissions) VALUES (?, 'Super Administrator', 'full')`).run(
      existing.id
    );
    console.log(`\nAdministrator account updated for ${email} (role: admin, bcrypt hashed).`);
  } else {
    const info = db
      .prepare(
        `INSERT INTO users (full_name, email, mobile, password_hash, role, is_verified, is_active)
         VALUES (?, ?, ?, ?, 'admin', 1, 1)`
      )
      .run(fullName, email, mobile, hash);
    db.prepare(`INSERT INTO admins (user_id, title, permissions) VALUES (?, 'Super Administrator', 'full')`).run(
      info.lastInsertRowid
    );
    console.log(`\nAdministrator account created for ${email} (role: admin, bcrypt hashed).`);
  }
}

main().catch((err) => {
  console.error('Failed to create administrator:', err.message);
  process.exit(1);
});
