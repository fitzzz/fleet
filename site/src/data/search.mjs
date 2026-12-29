// What search engines need beside a page's own words. This is the one place that holds the site's address.
export const address = 'https://fitzzz.github.io/fleet/';

// Where to say which pages changed. IndexNow passes it on to Bing and others. The key shows that it comes from this
// site; it isn't a secret, since the build publishes it as a file at the address.
export const indexNow = {
  endpoint: 'https://api.indexnow.org/indexnow',
  key: '6f2e2e6481cb2962fadc90c7226966f8',
};

// The codes that Google Search Console and Bing Webmaster Tools give out. The home page prints the ones filled in.
export const verification = { google: '', bing: '' };
