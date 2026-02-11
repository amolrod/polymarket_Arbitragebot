import { DatabaseService } from '../services/DatabaseService.ts';

async function migrate(): Promise<void> {
  const db = new DatabaseService();
  try {
    await db.initialize();
    console.log('✅ Database migration complete');
  } catch (err) {
    console.error('❌ Migration failed:', err);
    process.exit(1);
  } finally {
    await db.close();
  }
}

migrate();
