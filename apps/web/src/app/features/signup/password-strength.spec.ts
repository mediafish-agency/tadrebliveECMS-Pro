import { describe, expect, it } from 'vitest';
import { checkPassword } from './password-strength';

describe('checkPassword: the owner password of «بيانات مركزك»', () => {
  it('empty: no level, nothing to say yet', () => {
    expect(checkPassword('')).toEqual({ level: null, score: 0, problem: null });
  });

  it('shorter than 8 or longer than 200 blocks the form', () => {
    expect(checkPassword('Ab1!xyz')).toMatchObject({ level: 'weak', problem: 'short' });
    expect(checkPassword('a'.repeat(201))).toMatchObject({ problem: 'long' });
    expect(checkPassword('٠١٢٣٤٥٦')).toMatchObject({ problem: 'short' }); // Arabic-Indic digits count as digits
  });

  it.each([
    '12345678', '87654321', 'abcdefgh', '11111111', '٠٠٠٠٠٠٠٠', '12121212', 'abcabcab', 'password', 'Password1', 'qwerty123', 'ecmspro1',
  ])('%s is easy to guess', (pw) => {
    expect(checkPassword(pw)).toMatchObject({ level: 'weak', problem: 'guessable' });
  });

  it('the owner’s own mobile number, in any spelling, is easy to guess', () => {
    expect(checkPassword('01012345678', { phone: '+201012345678' }).problem).toBe('guessable');
    expect(checkPassword('x1012345678', { phone: '+201012345678' }).problem).toBe('guessable');
    expect(checkPassword('01099999999', { phone: '+201012345678' }).problem).toBeNull();
  });

  it('the slug with a short suffix is easy to guess', () => {
    expect(checkPassword('alnour123', { slug: 'alnour' }).problem).toBe('guessable');
    expect(checkPassword('alnour-center-2026!', { slug: 'alnour' }).problem).toBeNull();
  });

  it('the meter: weak (one class), fair (two classes or 10+), strong (12+ with three classes, or 16+)', () => {
    expect(checkPassword('kdmwpqzr')).toEqual({ level: 'weak', score: 1, problem: null });
    expect(checkPassword('kdmwpq92')).toEqual({ level: 'fair', score: 2, problem: null });
    expect(checkPassword('kdmwpqzrtv')).toEqual({ level: 'fair', score: 2, problem: null });
    expect(checkPassword('Kdmw-pq92zrT')).toEqual({ level: 'strong', score: 3, problem: null });
    expect(checkPassword('kdmwpqzrtvbnhjyx')).toEqual({ level: 'strong', score: 3, problem: null });
    expect(checkPassword('كلمة مرور طويلة')).toMatchObject({ problem: null }); // Arabic letters are allowed
  });
});
