'use strict'

const { readFileSync, openSync, fstatSync, closeSync } = require('node:fs')
const { reviewStageStaffEvidence } = require('../lib/events/stage-hosted-staff-evidence.ts')

if (require.main === module) {
  try {
    const files = process.argv.slice(2)
    if (files.length !== 1) throw Error()
    const fd = openSync(files[0], 'r')
    let raw
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.size > 64 * 1024) throw Error()
      raw = readFileSync(fd, 'utf8')
      if (Buffer.byteLength(raw) > 64 * 1024) throw Error()
    } finally { closeSync(fd) }
    const { binding, packet } = JSON.parse(raw)
    const result = reviewStageStaffEvidence(binding, packet, Date.now())
    process.stdout.write(JSON.stringify(result) + '\n')
    if (result.state === 'held') process.exitCode = 2
  } catch {
    process.stderr.write('Could not review the Stage staff evidence packet.\n')
    process.exitCode = 1
  }
}
