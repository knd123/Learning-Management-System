import type { Store } from './db/store.ts';
import type { BlobStore } from './files/blobStore.ts';
import type { AiService } from './services/ai.ts';
import type { CloudMeter } from './services/cloudCosts.ts';
import type { DriveVideos } from './services/drive.ts';
import type { Mailer } from './services/email.ts';
import type { GoogleSignIn } from './services/google.ts';

/** Everything the services need from the outside world; swapped for fakes in tests. */
export interface Deps {
  store: Store;
  blobs: BlobStore;
  mailer: Mailer;
  ai: AiService;
  /** Streams class recordings from mentors' Google Drives; null where the server has no Google account. */
  videos: DriveVideos | null;
  /** Reads what the Google Cloud project has used this month; absent where there is none. */
  cloud?: CloudMeter | null;
  /** "Sign in with Google"; null when no OAuth client ID is configured. */
  google: GoogleSignIn | null;
  now: () => Date;
  appUrl: string;
  sessionSecret: string;
  sessionDays: number;
  secureCookies: boolean;
  maxUploadMb: number;
  cronSecret: string;
  dataBackend: string;
  /** The one username that may sign in as the Abugida team (ADMIN_USERNAME). Empty allows any admin account (local demo, tests). */
  adminUsername?: string;
}
