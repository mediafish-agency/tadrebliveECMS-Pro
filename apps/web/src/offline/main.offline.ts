import '../zod-jitless'; // first: before any module that builds a zod schema (see the file)
import { bootstrapApplication } from '@angular/platform-browser';
import { OfflineApp, offlineConfig } from './offline.config';

bootstrapApplication(OfflineApp, offlineConfig).catch((err) => console.error(err));
