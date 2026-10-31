import '../zod-jitless'; // first: before any module that builds a zod schema (see the file)
import { bootstrapApplication } from '@angular/platform-browser';
import { OfflineApp, offlineConfig } from './offline.config';
import { reportFatal, runSelftest, watchPage } from './selftest-driver';

const watch = watchPage();
bootstrapApplication(OfflineApp, offlineConfig).then(() => runSelftest(watch)).catch((err) => reportFatal(watch, err));
