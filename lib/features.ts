// Switches for parts of the app that depend on server keys or are not ready.
// Off hides the part in every build. Turn one on once its server side is set up
// and it has been checked on a phone.

export const FEATURES = {
  /** Sound search in the reel editor. Needs IG_GRAPH_ACCESS_TOKEN and IG_USER_ID set on the audio-search function. */
  soundSearch: false,
} as const;
