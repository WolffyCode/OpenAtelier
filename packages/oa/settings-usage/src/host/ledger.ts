/**
 * The ledger of model calls: one row for each call, in a database of its own under the data root. It holds numbers, times
 * and ids, never a word of a conversation, its title or its folder. Sums of a quarter of an hour are kept beside the calls and
 * in memory, since the pages add up a year of them.
 */
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { CallGap, CallTokens, ModelCall } from '@openatelier/agent-contracts/host'
import { totalOf } from '../types.ts'
import type { Rate } from './prices.ts'

/** The machine code of a ledger another version wrote. */
export const OA_USAGE_LEDGER_VERSION = 'OA_USAGE_LEDGER_VERSION'

const schemaVersion = 1
const directoryMode = 0o700
const fileMode = 0o600
/** Every time zone is a whole number of these from the others. */
export const quarterMs = 15 * 60 * 1000

/** A model provider under one CLI, as calls are told apart by it. */
export interface House {
  readonly cli: string
  /** The same for every CLI that uses the address. */
  readonly house: string
  readonly name: string
}

/** The calls of one conversation with one provider and model in a quarter of an hour, added up. */
export interface Slot extends CallTokens {
  /** Quarters of an hour since the Unix epoch. */
  readonly quarter: number
  readonly session: string
  readonly house: number
  readonly modelId: string
  readonly calls: number
  /** In US dollars, of the calls whose price is known. */
  readonly cost: number
  /** Tokens of the calls whose price is not. */
  readonly unpriced: number
}
type OpenSlot = { -readonly [Key in keyof Slot]: Slot[Key] }

/** How far the records of a segment were read. */
export interface Reading {
  readonly mark: string | undefined
  /** When it had moved last as all of it was read; 0 before. */
  readonly seen: number
  readonly gap?: { readonly kind: CallGap; readonly since: number }
}

/** What one reading adds. */
export interface Entry {
  readonly session: string
  /** The one of its segments that was read. */
  readonly segment: string
  readonly calls: readonly { readonly call: ModelCall; readonly house: House; readonly rate: Rate | undefined }[]
  readonly reading: Reading
}

/** The calls of a provider and model whose price is not known. */
export interface Unpriced { readonly house: number; readonly modelId: string }

// An alias, as a row of the database is only compared with one.
type CallRow = {
  at: number
  session: number
  house: number
  model: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  rate: number | null
  cost: number | null
}

const tokenColumns = 'input INTEGER NOT NULL, cacheRead INTEGER NOT NULL, cacheWrite INTEGER NOT NULL, output INTEGER NOT NULL'
// `readings.session` holds the id of a segment. Another name would be another version, and what was counted could not be opened.
const tables = `
  CREATE TABLE words (id INTEGER PRIMARY KEY, word TEXT NOT NULL UNIQUE) STRICT;
  CREATE TABLE houses (id INTEGER PRIMARY KEY, cli TEXT NOT NULL, house TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (cli, house)) STRICT;
  CREATE TABLE rates (
    id INTEGER PRIMARY KEY, input REAL NOT NULL, cacheRead REAL NOT NULL, cacheWrite REAL NOT NULL, output REAL NOT NULL,
    UNIQUE (input, cacheRead, cacheWrite, output)
  ) STRICT;
  CREATE TABLE calls (
    cli INTEGER NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, session INTEGER NOT NULL, house INTEGER NOT NULL,
    model INTEGER NOT NULL, ${tokenColumns}, rate INTEGER, cost REAL, PRIMARY KEY (cli, key)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX unpriced ON calls (house, model) WHERE cost IS NULL;
  CREATE TABLE slots (
    quarter INTEGER NOT NULL, session INTEGER NOT NULL, house INTEGER NOT NULL, model INTEGER NOT NULL, ${tokenColumns},
    calls INTEGER NOT NULL, cost REAL NOT NULL, unpriced INTEGER NOT NULL, PRIMARY KEY (quarter, session, house, model)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE readings (session TEXT PRIMARY KEY, mark TEXT, seen INTEGER NOT NULL, gap TEXT, since INTEGER) STRICT;
  CREATE TABLE notes (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`

function costOf(tokens: CallTokens, rate: Rate): number {
  const { input, cacheRead, cacheWrite, output } = tokens
  return (input * rate.input + cacheRead * rate.cacheRead + cacheWrite * rate.cacheWrite + output * rate.output) / 1e6
}

function openFile(path: string): DatabaseSync {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: directoryMode })
    closeSync(openSync(path, 'a', fileMode))
  }
  const database = new DatabaseSync(path)
  try {
    database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
    const { user_version: version } = database.prepare('PRAGMA user_version').get() as { user_version: number }
    if (version === 0) database.exec(`BEGIN; ${tables} PRAGMA user_version = ${String(schemaVersion)}; COMMIT`)
    else if (version !== schemaVersion) {
      throw new HarnessError(`settings-usage: the ledger is of version ${String(version)}, and this one knows ${String(schemaVersion)}`, OA_USAGE_LEDGER_VERSION)
    }
    return database
  } catch (error) {
    database.close()
    throw error
  }
}

/** The calls, and what is kept beside them. Everything is written at once or not at all. */
export class Ledger {
  private readonly database: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()
  private readonly wordIds = new Map<string, number>()
  private readonly words = new Map<number, string>()
  private readonly known = new Map<number, House>()
  private readonly summed = new Map<string, OpenSlot>()
  private readonly listeners = new Set<() => void>()

  /** @param path The database, or `:memory:`. */
  constructor(path: string) {
    this.database = openFile(path)
    for (const { id, word } of this.all<{ id: number; word: string }>('SELECT id, word FROM words')) this.learn(id, word)
    for (const { id, ...house } of this.all<House & { id: number }>('SELECT id, cli, house, name FROM houses')) this.known.set(id, house)
    this.load()
  }

  /** The sums, in no order. */
  slots(): IterableIterator<Slot> { return this.summed.values() }

  /** Every provider calls were made with or that was named, by the number slots have for it. */
  get houses(): ReadonlyMap<number, House> { return this.known }

  /** @param listener Told after each change.
   * @returns the disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @param segment A segment of a conversation.
   * @returns How far it was read, undefined when it never was.
   */
  reading(segment: string): Reading | undefined {
    const row = this.run('SELECT mark, seen, gap, since FROM readings WHERE session = ?').get(segment)
    return row && readingIn(row)
  }

  /** @returns How far every segment was read, by its id. */
  readings(): Map<string, Reading> {
    const rows = this.all<{ session: string }>('SELECT session, mark, seen, gap, since FROM readings')
    return new Map(rows.map(row => [row.session, readingIn(row)]))
  }

  /** Keeps calls and how far they were read. A call that is there keeps its time, conversation, provider and price.
   * @param entry What was read.
   */
  write({ session, segment, calls, reading }: Entry): void {
    const changes = new Map<string, OpenSlot>()
    this.inOne(() => {
      for (const { call, house, rate } of calls) this.writeCall(session, call, house, rate, changes)
      this.writeSlots(changes)
      const { mark = null, seen, gap } = reading
      this.run('INSERT OR REPLACE INTO readings (session, mark, seen, gap, since) VALUES (?, ?, ?, ?, ?)')
        .run(segment, mark, seen, gap?.kind ?? null, gap?.since ?? null)
    })
    this.apply(changes)
  }

  /** @returns The providers and models with calls whose price is not known. */
  unpriced(): Unpriced[] {
    const rows = this.all<{ house: number; model: number }>('SELECT DISTINCT house, model FROM calls WHERE cost IS NULL')
    return rows.map(({ house, model }) => ({ house, modelId: this.word(model) }))
  }

  /** Puts a price to calls that had none.
   * @param of Their provider and model.
   * @param rateAt The price of one of them.
   */
  price({ house, modelId }: Unpriced, rateAt: (call: CallTokens & { readonly at: number }) => Rate | undefined): void {
    const model = this.wordIds.get(modelId)
    if (model === undefined) return
    const changes = new Map<string, OpenSlot>()
    this.inOne(() => {
      const rows = this.run('SELECT cli, key, at, session, house, model, input, cacheRead, cacheWrite, output FROM calls WHERE cost IS NULL AND house = ? AND model = ?')
        .all(house, model) as (CallRow & { cli: number; key: string })[]
      for (const row of rows) {
        const rate = rateAt(row)
        if (rate === undefined) continue
        const cost = costOf(row, rate)
        this.run('UPDATE calls SET rate = ?, cost = ? WHERE cli = ? AND key = ?').run(this.rateId(rate), cost, row.cli, row.key)
        const slot = this.slotIn(changes, row)
        slot.cost += cost
        slot.unpriced -= totalOf(row)
      }
      this.writeSlots(changes)
    })
    this.apply(changes)
  }

  /** Remembers the names providers have now.
   * @param houses Providers.
   */
  name(houses: readonly House[]): void {
    const isNews = houses.filter(house => ![...this.known.values()].some(known => (
      known.cli === house.cli && known.house === house.house && known.name === house.name)))
    if (isNews.length === 0) return
    this.inOne(() => { isNews.forEach((house) => { this.houseId(house) }) })
    this.tell()
  }

  /** @param name What is kept.
   * @returns It, undefined when nothing was.
   */
  note(name: string): unknown {
    const row = this.run('SELECT value FROM notes WHERE name = ?').get(name)
    return row === undefined ? undefined : JSON.parse(String(row.value))
  }

  /** @param name What to keep.
   * @param value Its value, as JSON holds it.
   */
  keep(name: string, value: unknown): void {
    this.run('INSERT OR REPLACE INTO notes (name, value) VALUES (?, ?)').run(name, JSON.stringify(value))
    this.tell()
  }

  /** Lets go of the database. */
  close(): void {
    this.database.close()
  }

  private writeCall(session: string, call: ModelCall, house: House, rate: Rate | undefined, changes: Map<string, OpenSlot>): void {
    const cli = this.wordId(house.cli)
    const model = this.wordId(call.modelId)
    const before = this.run('SELECT at, session, house, model, input, cacheRead, cacheWrite, output, rate, cost FROM calls WHERE cli = ? AND key = ?')
      .get(cli, call.key) as CallRow | undefined
    const tokens = { input: call.input, cacheRead: call.cacheRead, cacheWrite: call.cacheWrite, output: call.output }
    if (before !== undefined && before.model === model && totalOf(before) === totalOf(tokens) && before.output === tokens.output) return
    if (before !== undefined) this.count(changes, before, -1)
    const agreed = before?.rate == null ? rate : this.rate(before.rate)
    const after: CallRow = {
      at: before?.at ?? call.at, session: before?.session ?? this.wordId(session), house: before?.house ?? this.houseId(house), model,
      ...tokens, rate: agreed === undefined ? null : this.rateId(agreed), cost: agreed === undefined ? null : costOf(tokens, agreed),
    }
    this.run('INSERT OR REPLACE INTO calls (cli, key, at, session, house, model, input, cacheRead, cacheWrite, output, rate, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        cli, call.key, after.at, after.session, after.house, model,
        after.input, after.cacheRead, after.cacheWrite, after.output, after.rate, after.cost,
      )
    this.count(changes, after, 1)
  }

  private count(changes: Map<string, OpenSlot>, row: CallRow, sign: 1 | -1): void {
    const slot = this.slotIn(changes, row)
    slot.calls += sign
    slot.input += sign * row.input
    slot.cacheRead += sign * row.cacheRead
    slot.cacheWrite += sign * row.cacheWrite
    slot.output += sign * row.output
    slot.cost += sign * (row.cost ?? 0)
    if (row.cost === null) slot.unpriced += sign * totalOf(row)
  }

  private slotIn(changes: Map<string, OpenSlot>, row: Pick<CallRow, 'at' | 'session' | 'house' | 'model'>): OpenSlot {
    const { at, session, house, model } = row
    const quarter = Math.floor(at / quarterMs)
    const key = [quarter, session, house, model].join()
    const slot = changes.get(key) ?? {
      quarter, session: this.word(session), house, modelId: this.word(model),
      calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, unpriced: 0,
    }
    changes.set(key, slot)
    return slot
  }

  private writeSlots(changes: ReadonlyMap<string, OpenSlot>): void {
    const add = this.run(`INSERT INTO slots (quarter, session, house, model, input, cacheRead, cacheWrite, output, calls, cost, unpriced)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET input = input + excluded.input,
      cacheRead = cacheRead + excluded.cacheRead, cacheWrite = cacheWrite + excluded.cacheWrite,
      output = output + excluded.output, calls = calls + excluded.calls,
      cost = cost + excluded.cost, unpriced = unpriced + excluded.unpriced`)
    for (const [key, slot] of changes) {
      const [quarter = 0, session = 0, house = 0, model = 0] = key.split(',').map(Number)
      const { input, cacheRead, cacheWrite, output, calls, cost, unpriced } = slot
      add.run(quarter, session, house, model, input, cacheRead, cacheWrite, output, calls, cost, unpriced)
    }
  }

  /** What was written is counted in memory as well. */
  private apply(changes: ReadonlyMap<string, OpenSlot>): void {
    for (const [key, change] of changes) {
      const slot = this.summed.get(key)
      if (slot === undefined) {
        this.summed.set(key, change)
        continue
      }
      for (const name of ['calls', 'input', 'cacheRead', 'cacheWrite', 'output', 'cost', 'unpriced'] as const) slot[name] += change[name]
    }
    this.tell()
  }

  private load(): void {
    type Row = Omit<OpenSlot, 'session' | 'modelId'> & { session: number; model: number }
    for (const { session, model, ...sums } of this.all<Row>('SELECT * FROM slots')) {
      const key = [sums.quarter, session, sums.house, model].join()
      this.summed.set(key, { ...sums, session: this.word(session), modelId: this.word(model) })
    }
  }

  private houseId(house: House): number {
    const known = [...this.known].find(([, other]) => other.cli === house.cli && other.house === house.house)
    if (known?.[1].name === house.name) return known[0]
    const row = this.run('INSERT INTO houses (cli, house, name) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name RETURNING id')
      .get(house.cli, house.house, house.name)
    const id = Number(row?.id)
    this.known.set(id, { cli: house.cli, house: house.house, name: house.name })
    return id
  }

  private rateId({ input, cacheRead, cacheWrite, output }: Rate): number {
    const row = this.run('INSERT INTO rates (input, cacheRead, cacheWrite, output) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET input = input RETURNING id')
      .get(input, cacheRead, cacheWrite, output)
    return Number(row?.id)
  }

  private rate(id: number): Rate {
    return this.run('SELECT input, cacheRead, cacheWrite, output FROM rates WHERE id = ?').get(id) as { -readonly [Key in keyof Rate]: number }
  }

  private learn(id: number, word: string): number {
    this.wordIds.set(word, id)
    this.words.set(id, word)
    return id
  }

  private wordId(word: string): number {
    return this.wordIds.get(word) ?? this.learn(Number(this.run('INSERT INTO words (word) VALUES (?) RETURNING id').get(word)?.id), word)
  }

  private word(id: number): string {
    return this.words.get(id) ?? ''
  }

  /** What was learned meanwhile is forgotten when nothing was written. */
  private inOne(write: () => void): void {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      write()
      this.database.exec('COMMIT')
    } catch (error) {
      this.database.exec('ROLLBACK')
      const words = new Set(this.all<{ id: number }>('SELECT id FROM words').map(({ id }) => id))
      for (const [id, word] of this.words) {
        if (words.has(id)) continue
        this.words.delete(id)
        this.wordIds.delete(word)
      }
      this.known.clear()
      for (const { id, ...house } of this.all<House & { id: number }>('SELECT id, cli, house, name FROM houses')) this.known.set(id, house)
      throw error
    }
  }

  private all<Row>(sql: string): Row[] {
    return this.database.prepare(sql).all() as Row[]
  }

  private run(sql: string): StatementSync {
    const statement = this.statements.get(sql) ?? this.database.prepare(sql)
    this.statements.set(sql, statement)
    return statement
  }

  private tell(): void {
    this.listeners.forEach((listener) => { listener() })
  }
}

function readingIn(row: Record<string, unknown>): Reading {
  const { mark, seen, gap, since } = row as { mark: string | null; seen: number; gap: CallGap | null; since: number | null }
  return { mark: mark ?? undefined, seen, ...(gap === null ? {} : { gap: { kind: gap, since: since ?? seen } }) }
}
