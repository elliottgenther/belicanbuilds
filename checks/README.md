# Website checks

These are not part of the public site. They open every page at desktop and phone size and look for problems.

    cd checks && npm install
    node check.mjs http://localhost:1313

Add `--lighthouse` for speed scores. Set `CHROME` if Chrome is not at /usr/bin/google-chrome.
The contact form is tested against a made-up local address, so no message ever goes out.
