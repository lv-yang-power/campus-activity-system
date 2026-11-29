const { spawnSync } = require('node:child_process');

// The suite creates a uniquely named campus_activity_test_* database and removes only that database.
const result = spawnSync(process.execPath, ['--test', 'test/activities.mysql.test.js'], {
  stdio: 'inherit', env: { ...process.env, MYSQL_TEST: '1' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
