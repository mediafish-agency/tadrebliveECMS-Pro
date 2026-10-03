import { z } from 'zod';

export const LoginSchema = z.object({
  login: z.string().trim().min(1, { error: 'required' }).max(200),
  password: z.string().min(1, { error: 'required' }).max(200),
});

export const ChangePasswordSchema = z.object({
  current: z.string().min(1, { error: 'required' }).max(200),
  next: z.string().min(8, { error: 'password_too_short' }).max(200),
}).refine((v) => v.current !== v.next, { path: ['next'], error: 'password_unchanged' });
