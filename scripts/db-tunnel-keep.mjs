#!/usr/bin/env node
// npm run db:tunnel:keep — the database forward that survives a closed laptop lid.
//
// WHY THIS EXISTS AND `db:tunnel` DOES NOT
//   `db:tunnel` is a foreground `ssh -N` carrying `ServerAliveInterval=30`, which notices a link that
//   dies while the machine is awake. Sleep is a different failure: the socket is destroyed and the ssh
//   process exits with it, and no keepalive can fire from inside suspend. Measured here rather than
//   assumed — Kernel-Power events 506/507 at 00:35 and 00:49 on 2026-12-16 with no reboot between them,
//   and `connect ECONNREFUSED 127.0.0.1:5432` on the next request the dev server made afterwards. The
//   rule this replaces, "open the tunnel and leave that terminal open", is one you have to remember.
//
// WHY IT ASKS POSTGRES INSTEAD OF CHECKING THE PORT
//   `db/README.md` warns that the local port may be "free or, worse, held by a local" cluster, and this
//   machine does own a portable PostgreSQL 17 wanting 5432. A listening socket therefore proves nothing,
//   so every check connects and runs `select 1`. If the port is open but is not answering as Postgres,
//   this reports it and touches nothing — reopening a forward cannot win that argument.
//
// WHY THE FORWARD IS BUILT FROM `DATABASE_URL` AND NOT COPY-PASTED FROM `db:tunnel`
//   Both commands must agree on the local endpoint, and the thing that actually fails is the app's
//   connection string. Deriving `host:port` from `.env.local` means a changed port here follows itself;
//   a copied literal would quietly keep holding the wrong port open.
import { spawn } from 'node:child_process'
import net from 'node:net'
import { Client } from 'pg'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = argv.indexOf('--' + name)
  return at >= 0 ? argv[at + 1] : fallback
}

const INTERVAL = Math.max(3, Number(flag('interval', 15))) * 1000
// The ssh host alias, not the database's address: `listen_addresses = 'localhost'` on the server means
// there is no address to reach directly, which is the whole reason this file exists.
const TARGET = flag('target', 'oracle-oci')
const REMOTE_PORT = flag('remote-port', '5432')

process.loadEnvFile('.env.local')
const db = new URL(process.env.DATABASE_URL)
const HOST = db.hostname
const PORT = Number(db.port || 5432)

const ARGS = [
  '-N',
  '-o', 'ExitOnForwardFailure=yes',
  '-o', 'ServerAliveInterval=20',
  '-o', 'ServerAliveCountMax=3',
  '-L', `${HOST}:${PORT}:127.0.0.1:${REMOTE_PORT}`,
  TARGET,
]

const clock = () => new Date().toTimeString().slice(0, 8)
const log = (message) => console.log(`[${clock()}] db:tunnel:keep — ${message}`)

function portOpen() {
  return new Promise((resolve) => {
    const socket = net.connect(PORT, HOST)
    const settle = (value) => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(2500, () => settle(false))
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })
}

async function postgresAnswers() {
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  try {
    await client.connect()
    await client.query('select 1')
    return true
  } catch {
    return false
  } finally {
    await client.end().catch(() => {})
  }
}

let child = null
let state = 'starting'
let foreignTicks = 0
let stopping = false

const forwardAlive = () => child !== null && child.exitCode === null && !child.killed

function openForward() {
  if (forwardAlive()) return
  child = spawn('ssh', ARGS, { stdio: 'ignore' })
  child.on('exit', (code) => {
    child = null
    if (!stopping) log(`forward exited with code ${code}`)
  })
}

function stop(reason) {
  stopping = true
  if (child) child.kill()
  log(reason)
  process.exit(0)
}

process.on('SIGINT', () => stop('stopped'))
process.on('SIGTERM', () => stop('stopped'))

log(`holding ${HOST}:${PORT} to ${TARGET}, checking every ${INTERVAL / 1000}s. Ctrl+C to stop.`)

while (!stopping) {
  const listening = await portOpen()
  const healthy = listening ? await postgresAnswers() : false

  if (healthy) {
    foreignTicks = 0
    if (state !== 'up') log('up — Postgres is answering through the forward')
    state = 'up'
  } else if (listening) {
    if (foreignTicks % 20 === 0) {
      log(`${HOST}:${PORT} is open but is not this Postgres — a local cluster likely owns it. Left alone.`)
    }
    foreignTicks += 1
    state = 'foreign'
  } else {
    if (state !== 'down') log('down — nothing on the port, opening the forward')
    state = 'down'
    if (forwardAlive()) child.kill()
    openForward()
  }

  await new Promise((resolve) => setTimeout(resolve, INTERVAL))
}
