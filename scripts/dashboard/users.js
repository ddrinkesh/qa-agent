#!/usr/bin/env node
// Manage dashboard accounts from the QA PC.
//   npm run qa-users -- list
//   npm run qa-users -- add <name> [--admin]     (asks for the password, hidden)
//   npm run qa-users -- remove <name>
import readline from 'node:readline';
import { parseArgs, die } from '../lib/args.js';
import { addUser, removeUser, listUsers } from './auth.js';

const args = parseArgs();
const [cmd, name] = args._;

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : '');
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

try {
  if (cmd === 'list') {
    const users = listUsers();
    if (!users.length) console.log('No accounts yet.');
    for (const u of users) console.log(`${u.name.padEnd(24)} ${u.role.padEnd(7)} added ${u.created.slice(0, 10)}`);
  } else if (cmd === 'add' && name) {
    const pw = await askHidden(`Password for ${name} (10+ characters): `);
    const again = await askHidden('Repeat the password: ');
    if (pw !== again) die('The passwords do not match.');
    addUser(name, pw, args.admin ? 'admin' : 'member');
    console.log(`Added ${name} (${args.admin ? 'admin' : 'member'}).`);
  } else if (cmd === 'remove' && name) {
    removeUser(name);
    console.log(`Removed ${name}.`);
  } else {
    die('Usage: npm run qa-users -- list | add <name> [--admin] | remove <name>');
  }
} catch (e) {
  die(e.message);
}
