// No fetch handler, persistent credentials or message content.
self.addEventListener("push",event=>{
 event.waitUntil(self.registration.showNotification("Posse",{body:"A task has an update.",tag:"workspace"}))
})
self.addEventListener("notificationclick",event=>{
 event.notification.close()
 event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(windows=>windows[0]?.focus()))
})
