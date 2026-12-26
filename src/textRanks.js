// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Sorting hundreds of thousands of report rows by text (issue #118). A report of 30 languages names each item 30
// times, so each distinct text is kept once, compared once with the others and given a rank; the rows are then
// placed by rank, without comparing text again. Pure, unit tested in Node.

/** The distinct texts of one column. A text's id is its place in `values`; ids never change. */
export class TextList {
  #ids = new Map();
  #lower = [];
  #sorted = []; // ids in `compare` order, without the empty text
  #ranks = null;
  #size = 0;

  /** `compare(a, b)`: the order of two texts; texts it calls equal get the same rank. */
  constructor(compare) {
    this.compare = compare;
    this.values = [];
  }

  /** The id of `text` (null: the empty text), added when it is new. */
  add(text) {
    const s = String(text ?? '');
    let id = this.#ids.get(s);
    if (id === undefined) {
      id = this.values.push(s) - 1;
      this.#ids.set(s, id);
    }
    return id;
  }

  /** The id of `text`, or -1. */
  id(text) {
    return this.#ids.get(text) ?? -1;
  }

  /** Each text in lower case, by id. */
  get lower() {
    for (let id = this.#lower.length; id < this.values.length; id++) this.#lower.push(this.values[id].toLowerCase());
    return this.#lower;
  }

  /** { ranks: rank by id, size: how many ranks }. The empty text has the rank `size`. New texts are placed among the sorted ones. */
  get ranking() {
    const { values, compare } = this;
    if (this.#ranks?.length !== values.length) {
      const fresh = [];
      for (let id = this.#ranks?.length || 0; id < values.length; id++) if (values[id]) fresh.push(id);
      fresh.sort((a, b) => compare(values[a], values[b]));
      this.#sorted = merge(this.#sorted, fresh, (a, b) => compare(values[a], values[b]));
      const ranks = new Uint32Array(values.length);
      let rank = -1;
      this.#sorted.forEach((id, n) => {
        if (!n || compare(values[this.#sorted[n - 1]], values[id]) !== 0) rank++;
        ranks[id] = rank;
      });
      this.#size = rank + 1;
      const empty = this.id('');
      if (empty >= 0) ranks[empty] = this.#size;
      this.#ranks = ranks;
    }
    return { ranks: this.#ranks, size: this.#size };
  }
}

/** Two sorted lists as one. Each item of the shorter `few` finds its place by halving, so one new text costs few compares. */
function merge(many, few, compare) {
  if (!many.length) return few;
  const out = [];
  let from = 0;
  for (const item of few) {
    let lo = from;
    let hi = many.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compare(many[mid], item) <= 0) lo = mid + 1;
      else hi = mid;
    }
    while (from < lo) out.push(many[from++]);
    out.push(item);
  }
  while (from < many.length) out.push(many[from++]);
  return out;
}

/**
 * `order` (row numbers; null: 0 to n - 1) sorted by `rankOf(row)`, a whole number from 0 to `size`. Rows of the same
 * rank keep their order, so sorting by the last column first sorts by several columns.
 */
export function placeByRank(n, order, rankOf, size) {
  const start = new Uint32Array(size + 2);
  for (let row = 0; row < n; row++) start[rankOf(row) + 1]++;
  for (let r = 0; r <= size; r++) start[r + 1] += start[r];
  const out = new Uint32Array(n);
  for (let k = 0; k < n; k++) {
    const row = order ? order[k] : k;
    out[start[rankOf(row)]++] = row;
  }
  return out;
}
