# Word assets and local testing

The private NGame database contains 12 English and 12 Spanish level-two sample words with short, newly authored descriptions and examples. They are limited development data, not comprehensive dictionary coverage or a native-speaker-reviewed corpus. Word content and masks live in `ngame_private.word_assets`, with row-level security enabled and no direct player grants; they are not shipped as browser assets. A matching public, reproducible and properly licensed reviewed data pipeline remains to be built.

The server-only Latin bitmap renderer is original project code. It supports basic English and Spanish letters and accents; it does not render Hindi or Korean. Other levels and languages must be disabled until correct shaping, reviewed word counts, licensing and native-speaker review are available. Do not represent these sample assets as completed multilingual support.
