import { createContext, useContext } from 'react';
/** True only inside the test-account "today-v4" preview. */
export const PreviewContext = createContext(false);
export const usePreview = () => useContext(PreviewContext);
