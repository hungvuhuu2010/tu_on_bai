// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCgoV5qjNzyppJXuQASwfYOQ5mbfzq4jWo",
  authDomain: "he-thong-webapp-hoc-tap-839dc.firebaseapp.com",
  projectId: "he-thong-webapp-hoc-tap-839dc",
  storageBucket: "he-thong-webapp-hoc-tap-839dc.firebasestorage.app",
  messagingSenderId: "842022799530",
  appId: "1:842022799530:web:628f176bd547c196d1e8d3",
  measurementId: "G-2BRV4G5E8V"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);