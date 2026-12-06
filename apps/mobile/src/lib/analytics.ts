// F10 (founder "Proxy Mixpanel only"): the client-side Mixpanel mirror has been
// removed. Funnel events are mirrored to Mixpanel server-side only (the api
// forwards events rows to Mixpanel), so the app no longer bundles the
// mixpanel-react-native SDK or reads EXPO_PUBLIC_MIXPANEL_TOKEN — nothing on the
// device holds a Mixpanel token, and the release build no longer injects one.
//
// events.ts still calls analytics.track(...), so this keeps that call a safe no-op
// rather than deleting the call site. If client-side analytics is ever revived it
// is reintroduced here behind the server-proxy decision.
export const analytics = {
  track(_type: string, _payload: unknown, _userId: string | null): void {
    /* no-op: Mixpanel is server-side only (F10) */
  },
};
