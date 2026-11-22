const { Client } = require('pg');

async function createDatabase() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5432/postgres' });
  try {
    await client.connect();
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = 'apiforge_db'");
    if (res.rowCount === 0) {
      await client.query("CREATE DATABASE apiforge_db");
      console.log("Database 'apiforge_db' created successfully.");
    } else {
      console.log("Database 'apiforge_db' already exists.");
    }
  } catch (err) {
    console.error("Error creating database:", err);
  } finally {
    await client.end();
  }
}

createDatabase();
