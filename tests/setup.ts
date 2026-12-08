import 'dotenv/config';
import { randomBytes } from 'node:crypto';

process.env.APP_URL ??= 'http://localhost:3000';
process.env.APP_SECRET ??= randomBytes(32).toString('hex');
process.env.BACKUP_DIR ??= '/tmp/mock-mate-backups';
