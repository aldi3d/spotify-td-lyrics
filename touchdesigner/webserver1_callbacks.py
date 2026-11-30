import json


def onHTTPRequest(webServerDAT, request, response):
	response['statusCode'] = 200
	response['statusReason'] = 'OK'
	response['data'] = '<b>TouchDesigner Spotify Lyrics Bridge:</b> ' + webServerDAT.name
	return response


def onWebSocketOpen(webServerDAT, client, uri):
	return


def onWebSocketClose(webServerDAT, client):
	lyric_op = op('current_lyric')
	if lyric_op:
		lyric_op.text = ''
	bpm_op = op('spotify_bpm')
	if bpm_op:
		bpm_op.par.const1value = 0
		bpm_op.par.const3value = 0
	return


def onWebSocketReceiveText(webServerDAT, client, data):
	try:
		msg = json.loads(data)
		lyric_op = op('current_lyric')
		if lyric_op:
			lyric_op.text = msg.get('lyric', ' ')
		bpm_op = op('spotify_bpm')
		if bpm_op:
			bpm_op.par.const0value = msg.get('bpm', 0)
			bpm_op.par.const1value = msg.get('beat_pulse', 0)
			bpm_op.par.const2value = msg.get('energy', 0)
			bpm_op.par.const3value = msg.get('playing', 0)
	except Exception:
		lyric_op = op('current_lyric')
		if lyric_op:
			lyric_op.text = data
	return


def onWebSocketReceiveBinary(webServerDAT, client, data):
	webServerDAT.webSocketSendBinary(client, data)
	return


def onWebSocketReceivePing(webServerDAT, client, data):
	webServerDAT.webSocketSendPong(client, data=data)
	return


def onWebSocketReceivePong(webServerDAT, client, data):
	return


def onServerStart(webServerDAT):
	return


def onServerStop(webServerDAT):
	return
