/* =================== Tests: top-student ordering + cache prefix invalidation =================== */

import { beforeEach, describe, expect, it } from 'vitest';
import { sortTopStudents, type TopStudent } from './content';
import { getCached, removeCachedPrefix, setCached } from './cache';

function student(id: number, rank: number, grade: string): TopStudent {
  return { id, name: `s${id}`, image: '', rank, grade, gradeName: grade };
}

describe('sortTopStudents', () => {
  it('orders by rank, then grade, then id deterministically', () => {
    const input = [student(5, 2, 'cs'), student(3, 1, 'bac2'), student(1, 1, 'bac1'), student(4, 2, 'bac1'), student(2, 1, 'cs')];
    expect(sortTopStudents(input).map((s) => s.id)).toEqual([1, 3, 2, 4, 5]);
  });

  it('does not mutate the input array', () => {
    const input = [student(2, 2, 'bac1'), student(1, 1, 'bac1')];
    const before = input.map((s) => s.id);
    sortTopStudents(input);
    expect(input.map((s) => s.id)).toEqual(before);
  });
});

describe('removeCachedPrefix', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('removes every cache entry with the prefix, including the storage root', () => {
    setCached('myExamRank:1', { rank: 1 });
    setCached('myExamRank:2', { rank: 2 });
    setCached('topStudents', [{ id: 1 }]);

    removeCachedPrefix('myExamRank:');

    expect(getCached('myExamRank:1', 60_000)).toBeNull();
    expect(getCached('myExamRank:2', 60_000)).toBeNull();
    expect(getCached('topStudents', 60_000)).toEqual([{ id: 1 }]);
  });

  it('does not touch unrelated localStorage keys', () => {
    localStorage.setItem('codeacademy_draft:file-1', 'x');
    setCached('myExamRank:9', { rank: 9 });

    removeCachedPrefix('myExamRank:');

    expect(localStorage.getItem('codeacademy_draft:file-1')).toBe('x');
  });
});
