import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const app = initializeApp({
  projectId: process.env.FIREBASE_PROJECT_ID || 'demo-chat',
});

export const firestore = getFirestore(app);