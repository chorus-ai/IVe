import { configureStore, type Reducer } from '@reduxjs/toolkit'
import deepCopy from '../utils/deepcopy';
import { clearLocalStorage } from '../utils/localStorage';

// Every app under `apps/<name>/` may ship a Redux slice at `store/index.ts`
// Picked up automatically — no manual import needed when adding a new app.
const appStoreModules = import.meta.glob<Record<string, unknown>>('../apps/*/store/index.ts', { eager: true });

const appReducers: Record<string, Reducer> = {};
for (const [path, mod] of Object.entries(appStoreModules)) {
  const appName = path.match(/\.\.\/apps\/([^/]+)\/store\//)?.[1];
  const reducerKey = Object.keys(mod).find((key) => key.endsWith('Reducer'));
  if (!appName || !reducerKey) continue;
  appReducers[appName] = mod[reducerKey] as Reducer;
}

export interface FeatureUser {
  id: number;
  role: string;
  status?: string;
  featureId: number;
  userId: number;
}

export interface User {
  id: number;
  email?: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  loginType?: string;
  avatar?: string | null;
  isBot?: boolean;
  featureUsers?: Record<string, FeatureUser> | FeatureUser[];
}

interface Feature {
  id: number;
  name: string;
  app?: string;
}

interface MainState {
  user: User | null | undefined;
  features?: Feature[];
}

interface MainAction {
  type: string;
  user?: User;
  features?: Feature[];
  value?: { avatar: string | null };
}

const mainReducer = (state: MainState = { user: null }, action: MainAction) => {
  switch (action.type) {
    case 'LOGIN': {
      return { ...state, user: action.user };
    }
    case 'LOGOUT': {
      clearLocalStorage(['apps-remember']);
      return { ...state, user: null };
    }
    case 'GET_FEATURES': {
      return { ...state, features: action.features };
    }
    case 'UPDATE_AVATAR': {
      const new_user = deepCopy(state.user) as User | null;
      if (new_user && action.value) new_user.avatar = action.value.avatar;
      return { ...state, user: new_user };
    }
    default:
      return state;
  }
};

const reducers: { main: typeof mainReducer } & Record<string, Reducer> = {
  main: mainReducer,
  ...appReducers,
};

/**
 * CADA keeps loaded event files (a 30 s waveform is ~65k numbers) in
 * `cada.eventContent`. The dev-mode checks would walk them on every action and
 * DevTools would copy them into every snapshot, so all three skip that path.
 * The data is plain JSON and never mutated; nothing is lost by skipping it.
 */
const EVENT_CONTENT = 'cada.eventContent';
const hideEventContent = <S,>(state: S): S => {
  const cada = (state as { cada?: Record<string, unknown> }).cada;
  if (!cada?.eventContent) return state;
  return { ...state, cada: { ...cada, eventContent: `<${Object.keys(cada.eventContent).length} files>` } };
};

export const store = configureStore({
  reducer: reducers,
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      immutableCheck: { ignoredPaths: [EVENT_CONTENT] },
      serializableCheck: { ignoredPaths: [EVENT_CONTENT], ignoredActionPaths: ['meta.arg', 'meta.baseQueryMeta', 'payload.entry.data'] },
    }),
  devTools: {
    stateSanitizer: hideEventContent,
    actionSanitizer: (action) => {
      const payload = (action as { payload?: { entry?: { data?: unknown } } }).payload;
      return payload?.entry?.data ? { ...action, payload: { ...payload, entry: '<file data>' } } : action;
    },
  },
})

export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch