#!/usr/bin/env node
/**
 * Echo WhatsApp Bot - Test Runner
 * 
 * Runs all tests and generates a comprehensive report.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// Find all test files recursively
function findTestFiles() {
  const testFiles = [];
  const testDir = 'tests';
  
  if (!fs.existsSync(testDir)) {
    return testFiles;
  }
  
  // Recursively walk the tests directory
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
        testFiles.push(fullPath);
      }
    }
  }
  
  walk(testDir);
  
  return testFiles;
}

// Parse TAP output from a single test file
function parseTapOutput(output) {
  const results = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    cancelled: 0,
    suites: 0,
    duration: 0,
    failures: [],
    hasActualTests: false
  };
  
  const lines = output.split('\n');
  
  for (const line of lines) {
    const totalMatch = line.match(/^# tests (\d+)/);
    if (totalMatch) results.total = parseInt(totalMatch[1]);
    
    const passMatch = line.match(/^# pass (\d+)/);
    if (passMatch) results.passed = parseInt(passMatch[1]);
    
    const failMatch = line.match(/^# fail (\d+)/);
    if (failMatch) results.failed = parseInt(failMatch[1]);
    
    const skipMatch = line.match(/^# skipped (\d+)/);
    if (skipMatch) results.skipped = parseInt(skipMatch[1]);
    
    const cancelMatch = line.match(/^# cancelled (\d+)/);
    if (cancelMatch) results.cancelled = parseInt(cancelMatch[1]);
    
    const suitesMatch = line.match(/^# suites (\d+)/);
    if (suitesMatch) results.suites = parseInt(suitesMatch[1]);
    
    const durationMatch = line.match(/^# duration_ms (\d+)/);
    if (durationMatch) results.duration = parseInt(durationMatch[1]);
    
    // Track failures
    if (line.startsWith('not ok') && !line.includes('Subtest:')) {
      const match = line.match(/not ok (\d+) - (.+)/);
      if (match) {
        results.failures.push({
          number: match[1],
          name: match[2]
        });
      }
    }
    
    // Check for actual test definitions (not just the file wrapper)
    if (line.includes('Subtest:') && !line.trim().startsWith('#')) {
      results.hasActualTests = true;
    }
  }
  
  // If there are no suites but tests > 0, it means Node created a wrapper test
  // without actual test code
  if (results.suites === 0 && results.total > 0) {
    results.hasActualTests = false;
  }
  
  return results;
}

// Run a single test file
async function runTestFile(file) {
  return new Promise((resolve) => {
    const node = spawn('node', ['--test', '--test-reporter=tap', file], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    
    let stdout = '';
    let stderr = '';
    
    node.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    
    node.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    
    node.on('close', (code) => {
      const results = parseTapOutput(stdout);
      resolve({
        file,
        code,
        results,
        stdout,
        stderr
      });
    });
  });
}

// Run all tests
async function main() {
  const testFiles = findTestFiles();
  
  if (testFiles.length === 0) {
    console.log('⚠️  No test files found.');
    console.log('   Expected test files in:');
    console.log('   - tests/commands/*.test.js');
    console.log('   - tests/handlers/*.test.js');
    console.log('   - tests/utils/*.test.js');
    process.exit(1);
  }
  
  console.log(`\n🧪 Running ${testFiles.length} test file(s):\n`);
  
  const aggregatedResults = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    cancelled: 0,
    duration: 0,
    failures: [],
    fileErrors: []
  };
  
  const startTime = Date.now();
  
  for (const file of testFiles) {
    console.log(`   📄 ${file}`);
    
    const result = await runTestFile(file);
    
    // Check for process errors (crash, cannot start, etc.)
    // Note: Node's test runner exits with code 1 when tests fail, but that's not a process error
    // A process error is when the file cannot even be loaded or crashes before tests run
    if (result.code !== 0 && result.code !== 1) {
      aggregatedResults.fileErrors.push({
        file: file,
        code: result.code,
        stderr: result.stderr
      });
    }
    
    // Check for files with no actual tests (only Node's wrapper test)
    if (!result.results.hasActualTests && result.results.suites === 0) {
      aggregatedResults.fileErrors.push({
        file: file,
        code: 0,
        stderr: 'No actual tests found in file'
      });
    }
    
    aggregatedResults.total += result.results.total;
    aggregatedResults.passed += result.results.passed;
    aggregatedResults.failed += result.results.failed;
    aggregatedResults.skipped += result.results.skipped;
    aggregatedResults.cancelled += result.results.cancelled;
    aggregatedResults.duration += result.results.duration;
    aggregatedResults.failures.push(...result.results.failures);
  }
  
  const totalDuration = Date.now() - startTime;
  
  console.log('\n' + '='.repeat(70));
  console.log('TEST REPORT');
  console.log('='.repeat(70));
  console.log(`Files:    ${testFiles.length}`);
  console.log(`Total:    ${aggregatedResults.total}`);
  console.log(`Passed:   ${aggregatedResults.passed}`);
  console.log(`Failed:   ${aggregatedResults.failed}`);
  console.log(`Skipped:  ${aggregatedResults.skipped}`);
  console.log(`Cancelled: ${aggregatedResults.cancelled}`);
  console.log(`Duration: ${totalDuration}ms`);
  console.log('='.repeat(70));
  
  if (aggregatedResults.failures.length > 0) {
    console.log('\nFAILURES:');
    console.log('-'.repeat(70));
    aggregatedResults.failures.forEach((f, i) => {
      console.log(`\n${i + 1}. Test ${f.number}: ${f.name}`);
    });
    console.log('\n' + '='.repeat(70));
  }
  
  if (aggregatedResults.fileErrors.length > 0) {
    console.log('\nFILE ERRORS:');
    console.log('-'.repeat(70));
    aggregatedResults.fileErrors.forEach((err, i) => {
      console.log(`\n${i + 1}. ${err.file}`);
      console.log(`   Exit code: ${err.code}`);
      if (err.stderr) {
        console.log(`   Error: ${err.stderr.trim().split('\n')[0]}`);
      }
    });
    console.log('\n' + '='.repeat(70));
  }
  
  // Prevent false positives: fail if no tests executed or any test failed
  const hasTests = aggregatedResults.total > 0 || aggregatedResults.passed > 0 || aggregatedResults.failed > 0;
  const hasErrors = aggregatedResults.failed > 0 || aggregatedResults.fileErrors.length > 0 || !hasTests;
  
  if (hasErrors) {
    console.log('\n❌ Some tests failed or no tests executed.\n');
    process.exit(1);
  } else {
    console.log('\n✅ All tests passed!\n');
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Error running tests:', err);
  process.exit(1);
});
