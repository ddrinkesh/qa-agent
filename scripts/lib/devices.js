// The screens QA tests on. Used by playwright.config.js and by the browser for special requests.
import { devices } from '@playwright/test';

export const DEVICE_PRESETS = {
  mobile: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  tablet: { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  laptop: { viewport: { width: 1024, height: 768 } },
  desktop: { viewport: { width: 1440, height: 900 } },
};

// Touch devices send a real mobile/tablet user agent: themes and apps that sniff the UA
// (mobile menus, pop-ups, app widgets) must see a phone or tablet, not desktop Chrome.
// Firefox has no mobile emulation, so it keeps its desktop UA.
export const TOUCH_UA = {
  mobile: { chromium: devices['Pixel 7'].userAgent, webkit: devices['iPhone 13'].userAgent },
  tablet: { chromium: devices['iPad Mini'].userAgent, webkit: devices['iPad Mini'].userAgent },
};
