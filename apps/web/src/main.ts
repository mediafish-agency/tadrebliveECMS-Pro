import './zod-jitless'; // first: before any module that builds a zod schema (see the file)
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { preloadPortal } from './app/portal-preload';

// `/portal/**`: a login link's #t= leaves the address bar before the app starts (Q4-B3), and the portal's chunks download
// with the bootstrap, not after /api/boot (app/portal-preload.ts)
preloadPortal(location, history);
bootstrapApplication(App, appConfig).catch((err) => console.error(err));
