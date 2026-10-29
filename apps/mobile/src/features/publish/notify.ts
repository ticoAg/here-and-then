import { Alert, Platform, ToastAndroid } from 'react-native';

/** A short message that does not need an answer: a toast on Android, a plain alert elsewhere. */
export function notify(message: string): void {
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.LONG);
  else Alert.alert(message);
}
