// Starts every part of the page. The theme itself is set in the page's head, before the first paint.
import { startCopyButtons } from './copy-buttons.ebdb51e627.js';
import { startEnsembleRace } from './ensemble-race.73a4a97fe7.js';
import { startExamples } from './examples/examples.9241503d1c.js';
import { startHeroStreams } from './hero/streams.5e82b823a8.js';
import { startHowItWorks } from './how-it-works.64df2bcf5f.js';
import { startInstallDialog } from './install-dialog.c1a8aa1062.js';
import { startInstallOptions } from './install-options.3f20053551.js';
import { startHeader } from './menu.55f236442d.js';
import { startThemeSwitch } from './theme.5654247dd8.js';

startThemeSwitch();
startHeader();
startCopyButtons();
startInstallDialog();
startInstallOptions();
startHeroStreams();
startEnsembleRace();
startExamples();
startHowItWorks();
