import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Platform, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View } from 'react-native';

const HELPER_URL = 'http://192.168.86.29:3001/ask';
const LOCAL_WEB_HELPER_URL = 'http://localhost:3001/ask';
const AI_URL = Platform.OS !== 'web'
  ? HELPER_URL
  : (typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname) ? LOCAL_WEB_HELPER_URL : '/api/ask');
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FOLLOW_UP_MINUTES = 10;

function addMinutesToTime(time, minutes) {
  const [hours, mins] = time.split(':').map(Number);
  const total = (hours * 60 + mins + minutes) % (24 * 60);
  return { hour: Math.floor(total / 60), minute: total % 60 };
}

function addDaysToExpoWeekday(weekday, days) {
  return ((weekday - 1 + days) % 7) + 1;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export default function App() {
  const [sessions, setSessions] = useState([{ date: '2026-11-12', time: '15:30' }]);
  const [selectedDays, setSelectedDays] = useState([4]);
  const [message, setMessage] = useState('');
  const [question, setQuestion] = useState('');
  const [thinking, setThinking] = useState(false);
  const [checklist, setChecklist] = useState({ battery: false, sdCard: false, cameraOff: false });
  const [taskMode, setTaskMode] = useState('schedule');

  useEffect(() => {
    AsyncStorage.getItem('camera-reminder').then((saved) => {
      if (!saved) return;
      const reminder = JSON.parse(saved);
      setSessions(reminder.sessions || [{ date: reminder.date, time: reminder.time }]);
      setSelectedDays(reminder.selectedDays || [new Date(`${reminder.date}T00:00:00`).getDay()]);
      setMessage(reminder.message);
      setChecklist(reminder.checklist || { battery: false, sdCard: false, cameraOff: false });
    });
    if (Platform.OS !== 'web') {
      Notifications.requestPermissionsAsync();
      if (Platform.OS === 'android') Notifications.setNotificationChannelAsync('camera-reminder', { name: 'Camera Reminder', importance: Notifications.AndroidImportance.MAX, sound: 'default', vibrationPattern: [0, 250, 250, 250] });
    }
  }, []);

  async function createReminder() {
    if (taskMode === 'question' && !question.trim()) {
      Alert.alert('Type a question first', 'Write a question for the AI, then tap Ask AI.');
      return;
    }
    if (taskMode === 'schedule' && !selectedDays.length) {
      Alert.alert('Choose a class day', 'Select at least one day of the week.');
      return;
    }
    setThinking(true);
    setMessage('');
    try {
    const firstSession = sessions[0];
    const response = await fetch(AI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: firstSession.date, time: firstSession.time, question: taskMode === 'question' ? question.trim() : '' }),
      });
      const data = await response.json();
      if (!response.ok) {
        console.error(data.error?.fix || 'The AI request failed.');
        throw new Error(data.error?.message || 'The AI request failed.');
      }
      setMessage(data.message);
      if (taskMode === 'question') return;
      const freshChecklist = { battery: false, sdCard: false, cameraOff: false };
      setChecklist(freshChecklist);
      await AsyncStorage.setItem('camera-reminder', JSON.stringify({ sessions, selectedDays, message: data.message, checklist: freshChecklist }));
      const dates = sessions.map((session) => new Date(`${session.date}T${session.time}:00`));
      if (dates.some((date) => Number.isNaN(date.getTime()))) throw new Error('Check each class date and time.');
      try {
        if (Platform.OS === 'web') return;
        await Notifications.cancelAllScheduledNotificationsAsync();
        const weeklyReminders = selectedDays.map((weekday) => Notifications.scheduleNotificationAsync({
          content: { title: 'CAMERA CHECK', body: data.message, sound: 'default', priority: Notifications.AndroidNotificationPriority.MAX, channelId: 'camera-reminder' },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: weekday === 0 ? 1 : weekday + 1, hour: Number(firstSession.time.split(':')[0]), minute: Number(firstSession.time.split(':')[1]) },
        }));
        const weeklyFollowUps = selectedDays.map((weekday) => {
          const followUp = addMinutesToTime(firstSession.time, FOLLOW_UP_MINUTES);
          const dayOffset = Number(firstSession.time.split(':')[0]) * 60 + Number(firstSession.time.split(':')[1]) + FOLLOW_UP_MINUTES >= 24 * 60 ? 1 : 0;
          const expoWeekday = weekday === 0 ? 1 : weekday + 1;
          return Notifications.scheduleNotificationAsync({
            content: { title: 'SECOND CAMERA CHECK', body: 'If your checklist is not finished, remove the battery and SD card, turn the camera off, and ask the teacher if you need help.', sound: 'default', priority: Notifications.AndroidNotificationPriority.MAX, channelId: 'camera-reminder' },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: addDaysToExpoWeekday(expoWeekday, dayOffset), hour: followUp.hour, minute: followUp.minute },
          });
        });
        const followUpDates = dates.map((date) => Notifications.scheduleNotificationAsync({
          content: { title: 'SECOND CAMERA CHECK', body: 'If your checklist is not finished, remove the battery and SD card, turn the camera off, and ask the teacher if you need help.', sound: 'default', priority: Notifications.AndroidNotificationPriority.MAX, channelId: 'camera-reminder' },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(date.getTime() + FOLLOW_UP_MINUTES * 60 * 1000) },
        }));
        await Promise.all([...dates.map((date) => Notifications.scheduleNotificationAsync({
          content: { title: 'CAMERA CHECK', body: data.message, sound: 'default', priority: Notifications.AndroidNotificationPriority.MAX, channelId: 'camera-reminder' },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
        })), ...weeklyReminders, ...weeklyFollowUps, ...followUpDates]);
      } catch {
        Alert.alert('Reminder saved', 'The reminder is ready, but notifications are turned off. Enable notifications for Expo Go in iPad Settings.');
      }
    } catch (error) {
      Alert.alert('Could not create the reminder', error.message);
    } finally {
      setThinking(false);
    }
  }

  return (
    <SafeAreaView style={[styles.container, Platform.OS === 'web' && styles.webOuter]}>
      <View style={[styles.content, Platform.OS === 'web' && styles.webPhone]}>
        <Text style={styles.eyebrow}>CAMERA REMINDER</Text>
        <Text style={styles.title}>Leave the camera ready for the next person.</Text>
        <Text style={styles.subhead}>Tell me when video production class ends. I’ll remember it for you.</Text>
        <View style={styles.modeRow}>
          {['schedule', 'question'].map((mode) => <Pressable key={mode} accessibilityRole="button" onPress={() => setTaskMode(mode)} style={[styles.modeButton, taskMode === mode && styles.modeSelected]}><Text style={[styles.modeText, taskMode === mode && styles.modeTextSelected]}>{mode === 'schedule' ? 'Set class schedule' : 'Ask the AI'}</Text></Pressable>)}
        </View>
        {taskMode === 'question' ? <>
          <Text style={styles.label}>Ask anything</Text>
          <TextInput accessibilityLabel="Ask the AI anything" style={[styles.input, styles.questionInput]} value={question} onChangeText={setQuestion} placeholder="Type any question for the AI" multiline />
        </> : <>
        <Text style={styles.label}>Class dates and end times</Text>
        {sessions.map((session, index) => <View key={`session-${index}`} style={styles.sessionRow}>
          {Platform.OS === 'web' ? (
            <input aria-label={`Class date ${index + 1}`} type="date" value={session.date} onChange={(event) => setSessions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, date: event.target.value } : item))} style={styles.webDateInput} />
          ) : (
            <TextInput accessibilityLabel={`Class date ${index + 1}`} style={styles.input} value={session.date} onChangeText={(value) => setSessions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, date: value } : item))} placeholder="YYYY-MM-DD" />
          )}
          {Platform.OS === 'web' ? (
            <input aria-label={`Class time ${index + 1}`} type="time" value={session.time} onChange={(event) => setSessions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, time: event.target.value } : item))} style={styles.webTimeInput} />
          ) : (
            <TextInput accessibilityLabel={`Class time ${index + 1}`} style={styles.input} value={session.time} onChangeText={(value) => setSessions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, time: value } : item))} placeholder="HH:MM" />
          )}
          {sessions.length > 1 ? <Pressable accessibilityRole="button" onPress={() => setSessions((items) => items.filter((_, itemIndex) => itemIndex !== index))}><Text style={styles.removeText}>Remove</Text></Pressable> : null}
        </View>)}
        <Pressable accessibilityRole="button" onPress={() => setSessions((items) => [...items, { date: '', time: '' }])}><Text style={styles.addText}>+ Add another class</Text></Pressable>
        <Text style={styles.label}>Class days</Text>
        <View style={styles.daysRow}>
          {DAY_NAMES.map((day, index) => {
            const selected = selectedDays.includes(index);
            return <Pressable key={day} accessibilityRole="button" onPress={() => setSelectedDays((days) => selected ? days.filter((value) => value !== index) : [...days, index])} style={[styles.dayButton, selected && styles.daySelected]}><Text style={[styles.dayText, selected && styles.dayTextSelected]}>{day}</Text></Pressable>;
          })}
        </View>
        </>}
        <Pressable accessibilityRole="button" disabled={thinking} onPress={createReminder} style={[styles.button, thinking && styles.disabled]}>
          <Text style={styles.buttonText}>{thinking ? 'Thinking…' : taskMode === 'question' ? 'Ask AI' : 'Save weekly reminders'}</Text>
        </Pressable>
        {message ? <View accessibilityLiveRegion="assertive" style={styles.card}><Text style={styles.cardTitle}>{taskMode === 'question' ? 'AI RESPONSE' : 'CAMERA CHECK — NOTICE'}</Text><Text style={styles.reminder}>{message}</Text></View> : null}
        {message && taskMode === 'schedule' ? <View style={styles.checklist}>
          <Text style={styles.checklistTitle}>CHECK BEFORE YOU LEAVE</Text>
          {[['battery', 'Battery removed'], ['sdCard', 'SD card removed'], ['cameraOff', 'Camera turned off']].map(([key, label]) => {
            const checked = checklist[key];
            return <Pressable key={key} accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => setChecklist((current) => {
              const next = { ...current, [key]: !current[key] };
              AsyncStorage.mergeItem('camera-reminder', JSON.stringify({ checklist: next }));
              return next;
            })} style={[styles.checkRow, checked && styles.checkRowDone]}><Text style={[styles.checkMark, checked && styles.checkMarkDone]}>{checked ? '✓' : '○'}</Text><Text style={[styles.checkLabel, checked && styles.checkLabelDone]}>{label}</Text></Pressable>;
          })}
        </View> : null}
        <Text style={styles.safety}>Safety first: turn the camera off, ask the teacher if you need help, and follow the camera manual.</Text>
      </View>
      <StatusBar style="auto" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#10231d',
  },
  webOuter: { backgroundColor: '#e7e4dc', alignItems: 'center' },
  webPhone: { width: 400, maxWidth: '100%', minHeight: '100vh', backgroundColor: '#10231d' },
  webDateInput: { backgroundColor: '#f5f7ed', borderRadius: 12, border: 'none', padding: 15, fontSize: 18, color: '#10231d', width: '100%', boxSizing: 'border-box' },
  webTimeInput: { backgroundColor: '#f5f7ed', borderRadius: 12, border: 'none', padding: 15, fontSize: 18, color: '#10231d', width: '100%', boxSizing: 'border-box' },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 5 },
  sessionRow: { gap: 8, marginBottom: 4 },
  modeRow: { flexDirection: 'row', gap: 8 },
  modeButton: { backgroundColor: '#294239', borderRadius: 10, padding: 12, flex: 1, alignItems: 'center' },
  modeSelected: { backgroundColor: '#b8f36b' },
  modeText: { color: '#f5f7ed', fontWeight: '800', fontSize: 13 },
  modeTextSelected: { color: '#10231d' },
  addText: { color: '#b8f36b', fontSize: 15, fontWeight: '800', marginTop: 2 },
  removeText: { color: '#f2a6a6', fontSize: 13, fontWeight: '700' },
  dayButton: { backgroundColor: '#294239', borderRadius: 10, paddingVertical: 11, flex: 1, alignItems: 'center' },
  daySelected: { backgroundColor: '#b8f36b' },
  dayText: { color: '#f5f7ed', fontWeight: '700', fontSize: 12 },
  dayTextSelected: { color: '#10231d' },
  content: { padding: 24, gap: 12 },
  eyebrow: { color: '#b8f36b', fontWeight: '800', letterSpacing: 2, fontSize: 13 },
  title: { color: '#f5f7ed', fontSize: 32, fontWeight: '800', lineHeight: 37, marginTop: 6 },
  subhead: { color: '#c7d3cb', fontSize: 17, lineHeight: 24, marginBottom: 16 },
  label: { color: '#f5f7ed', fontSize: 15, fontWeight: '700', marginTop: 4 },
  input: { backgroundColor: '#f5f7ed', borderRadius: 12, padding: 15, fontSize: 18, color: '#10231d' },
  questionInput: { minHeight: 58, textAlignVertical: 'top' },
  button: { backgroundColor: '#b8f36b', borderRadius: 12, padding: 17, alignItems: 'center', marginTop: 8 },
  disabled: { opacity: 0.55 },
  buttonText: { color: '#10231d', fontWeight: '800', fontSize: 18 },
  card: { backgroundColor: '#b8f36b', borderRadius: 16, padding: 20, marginTop: 16, borderWidth: 3, borderColor: '#f5f7ed' },
  cardTitle: { color: '#10231d', fontSize: 14, fontWeight: '900', letterSpacing: 1.5 },
  reminder: { color: '#10231d', fontSize: 27, lineHeight: 33, fontWeight: '900', marginTop: 8 },
  checklist: { backgroundColor: '#f5f7ed', borderRadius: 16, padding: 16, marginTop: 4 },
  checklistTitle: { color: '#51705c', fontSize: 13, fontWeight: '900', letterSpacing: 1.2, marginBottom: 8 },
  checkRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#d8ded5' },
  checkRowDone: { backgroundColor: '#dff7ae' },
  checkMark: { color: '#51705c', fontSize: 28, width: 38, textAlign: 'center' },
  checkMarkDone: { color: '#245c32', fontWeight: '900' },
  checkLabel: { color: '#10231d', fontSize: 17, fontWeight: '700' },
  checkLabelDone: { color: '#245c32', textDecorationLine: 'line-through' },
  safety: { color: '#b8c8bd', fontSize: 13, lineHeight: 19, marginTop: 12 },
});
