// A tiny in-memory stand-in for the MongoDB driver, so tests run without a database server.
const match = (d, f) =>
  Object.entries(f || {}).every(([k, v]) =>
    v && typeof v === 'object' && '$in' in v ? v.$in.includes(d[k]) : d[k] === v,
  );
const project = (d, p) => {
  const c = { ...d };
  if (p && p._id === 0) delete c._id;
  return c;
};

class Cursor {
  constructor(docs) {
    this.docs = docs;
  }
  sort(s) {
    const [k, dir] = Object.entries(s)[0];
    this.docs.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * dir);
    return this;
  }
  limit(n) {
    this.docs = this.docs.slice(0, n);
    return this;
  }
  async toArray() {
    return this.docs;
  }
}
class Collection {
  constructor() {
    this.docs = [];
    this.n = 0;
    this.indexes = [];
  }
  find(f, o) {
    return new Cursor(this.docs.filter((d) => match(d, f)).map((d) => project(d, o && o.projection)));
  }
  async findOne(f, o) {
    const d = this.docs.find((x) => match(x, f));
    return d ? project(d, o && o.projection) : null;
  }
  async insertOne(d) {
    this.assertUnique(d);
    this.docs.push({ _id: ++this.n, ...d });
    return { insertedId: this.n };
  }
  async insertMany(a) {
    for (const d of a) await this.insertOne(d);
    return { insertedCount: a.length };
  }
  async deleteMany(f) {
    const b = this.docs.length;
    this.docs = this.docs.filter((d) => !match(d, f));
    return { deletedCount: b - this.docs.length };
  }
  async deleteOne(f) {
    const i = this.docs.findIndex((d) => match(d, f));
    if (i >= 0) this.docs.splice(i, 1);
    return { deletedCount: i >= 0 ? 1 : 0 };
  }
  async findOneAndDelete(f) {
    const i = this.docs.findIndex((d) => match(d, f));
    return i >= 0 ? this.docs.splice(i, 1)[0] : null;
  }
  async countDocuments(f) {
    return this.docs.filter((d) => match(d, f)).length;
  }
  async updateOne(f, u, o) {
    let d = this.docs.find((x) => match(x, f));
    if (!d) {
      if (!(o && o.upsert)) return { matchedCount: 0 };
      d = { ...f, ...(u.$setOnInsert || {}) };
      this.docs.push(d);
    }
    Object.assign(d, u.$set || {});
    return { matchedCount: 1 };
  }
  async bulkWrite(ops) {
    for (const { replaceOne: r } of ops) {
      const i = this.docs.findIndex((d) => match(d, r.filter));
      const replacement = { ...(i >= 0 ? { _id: this.docs[i]._id } : { _id: ++this.n }), ...r.replacement };
      this.assertUnique(replacement, i);
      if (i >= 0) this.docs[i] = replacement;
      else this.docs.push(replacement);
    }
  }
  assertUnique(candidate, ignoreIndex = -1) {
    for (const { keys, options } of this.indexes) {
      if (!options.unique) continue;
      const fields = Object.keys(keys);
      if (options.sparse && fields.some((field) => candidate[field] === undefined)) continue;
      const duplicate = this.docs.some(
        (doc, index) => index !== ignoreIndex && fields.every((field) => doc[field] === candidate[field]),
      );
      if (duplicate) {
        const error = new Error('Duplicate key');
        error.code = 11000;
        error.keyPattern = keys;
        throw error;
      }
    }
  }
  async createIndex(keys, options = {}) {
    const existing = this.indexes.find((index) => JSON.stringify(index.keys) === JSON.stringify(keys));
    if (!existing) this.indexes.push({ keys, options });
  }
}
class MockDb {
  constructor() {
    this.cols = {};
  }
  collection(n) {
    return this.cols[n] || (this.cols[n] = new Collection());
  }
}
module.exports = { MockDb };
