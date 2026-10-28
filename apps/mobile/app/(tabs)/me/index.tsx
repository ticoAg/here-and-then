import { Link } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

export default function MeScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Me</Text>
      <Text style={styles.h}>Debug</Text>
      <Link href="/me/s1" style={styles.link}>
        S1: media index benchmark
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 12 },
  title: { fontSize: 20 },
  h: { fontSize: 16, fontWeight: '600', marginTop: 16 },
  link: { color: '#1d6fe0', paddingVertical: 8 },
});
