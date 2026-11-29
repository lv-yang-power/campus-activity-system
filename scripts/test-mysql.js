const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// The suite creates a uniquely named campus_activity_test_* database and removes only that database.
const testFiles = fs.readdirSync(path.join(__dirname, '..', 'test'))
  .filter((name) => name.endsWith('.mysql.test.js'))
  .sort()
  .map((name) => path.join('test', name));
const result = spawnSync(process.execPath, ['--test', ...testFiles], {
  stdio: 'inherit', env: { ...process.env, MYSQL_TEST: '1' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
