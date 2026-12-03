import { useState } from 'react';
import { Button, FlatList, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View } from 'react-native';
import { addItem, countLine, ordered, toggleItem } from './lib.js';

export default function App() {
  const [list, setList] = useState([]);
  const [text, setText] = useState('');
  const add = () => {
    setList((l) => addItem(l, text));
    setText('');
  };
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>__PROJECT_NAME__</Text>
      <View style={styles.row}>
        <TextInput style={styles.input} value={text} onChangeText={setText} placeholder="Add something" onSubmitEditing={add} accessibilityLabel="New item" />
        <Button title="Add" onPress={add} />
      </View>
      <FlatList
        data={ordered(list)}
        renderItem={({ item }) => (
          <Pressable onPress={() => setList((l) => toggleItem(l, item.key))} accessibilityRole="checkbox" accessibilityState={{ checked: item.done }}>
            <Text style={item.done ? styles.done : styles.item}>{item.text}</Text>
          </Pressable>
        )}
      />
      <Text style={styles.count}>{countLine(list)}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16 },
  title: { fontSize: 24, fontWeight: '600', marginBottom: 12 },
  row: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  input: { flex: 1, borderWidth: 1, borderColor: '#999', borderRadius: 6, padding: 8 },
  item: { fontSize: 18, paddingVertical: 8 },
  done: { fontSize: 18, paddingVertical: 8, textDecorationLine: 'line-through', opacity: 0.5 },
  count: { marginTop: 12, opacity: 0.7 },
});
