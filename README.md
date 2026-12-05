# agilenox-figures

Keeps the public figures on [agilenox.in](https://agilenox.in) up to date. Every 15 minutes GitHub runs a small updater (`updater/`). It fetches official figures from six public sources, checks them, and keeps the last good copy in the branch `data` (folder `live/`). agilenox.in copies those files and shows them on its pages.

- **Only these sources:**
  - www.federalreserve.gov
  - www.eia.gov
  - stats.bis.org
  - api.worldbank.org
  - earthquake.usgs.gov
  - firms.modaps.eosdis.nasa.gov
- **Nothing is changed.** Values are copied exactly as published, with their dates.
- **Bad figures are refused.** Before anything is kept, the updater checks:
  - that dates are in order and never in the future;
  - that every value is possible;
  - that there is no odd jump between neighbouring values;
  - that the figures are fresh enough;
  - that two official pages agree, where there are two;
  - that the right source is named.

  If a check fails, the last good figures stay, and `live/status.json` says what failed.
- **The sources' own terms are watched.** Once a day the updater reads the terms pages of the Federal Reserve, EIA, BIS and World Bank and checks that the sentences that allow this use are still there. If one is gone, or a page cannot be read for 7 days, that source's figures stop updating (the last good ones stay), `live/status.json` shows `terms_alarm`, and the run fails once so the owner is told. USGS and NASA FIRMS block automatic reading of their terms pages, so people re-read those.
- **No keys or passwords.** It uses no outside actions or libraries.

## Sources and credits

The figures belong to their sources and keep the sources' own terms. None of the sources endorses AgileNox.

| Figures | Source and credit |
|---|---|
| Exchange rates, dollar indexes, Treasury yields, discount rate | Board of Governors of the Federal Reserve System, H.10 and H.15 releases (public domain) |
| Crude oil cost and stocks | U.S. Energy Information Administration (public domain) |
| Central bank policy rates | Bank for International Settlements, central bank policy rates, from each central bank. Use of the statistics is unrestricted provided the BIS is cited as the source. |
| India and 18 other economies | The World Bank: World Development Indicators, CC BY 4.0 |
| Earthquakes | U.S. Geological Survey, Earthquake Hazards Program (public domain; credit: U.S. Geological Survey) |
| Fire hot spots over South Asia | NASA FIRMS, VIIRS on NOAA-20 and NOAA-21 (NASA LANCE) |

**Not a warning service and not advice.** For earthquake or fire warnings, follow the India Meteorological Department, the National Center for Seismology and your local authorities. Nothing here is investment advice. AgileNox is not a SEBI-registered adviser or research analyst.
