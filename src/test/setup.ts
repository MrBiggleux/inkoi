// Préparation commune des tests (vite.config.ts, `test.setupFiles`).
import { useLanguageStore } from '@/store/language';

// Les attentes des tests sont écrites en français (langue de référence) : la langue du
// système de la machine (souvent l'anglais en CI) ne doit pas les changer.
useLanguageStore.setState({ language: 'fr' });
