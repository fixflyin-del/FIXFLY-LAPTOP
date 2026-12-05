package com.example

import android.content.Context
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await

/**
 * Fixfly native Firebase Firestore & Authentication integration.
 * Connects to the provisioned named Firestore database via `R.string.firestore_database_id`
 * and supports Google Sign-In via Jetpack CredentialManager (`GetSignInWithGoogleOption`).
 */
class FixflyFirebaseRepository(private val context: Context) {

  private val tag = "FixflyFirebaseRepo"

  val isInitialized: Boolean by lazy {
    try {
      FirebaseApp.getApps(context).isNotEmpty() || FirebaseApp.initializeApp(context) != null
    } catch (e: Exception) {
      Log.w(tag, "FirebaseApp init skipped: ${e.message}")
      false
    }
  }

  val auth: FirebaseAuth by lazy { Firebase.auth }

  val firestore: FirebaseFirestore by lazy {
    val dbId = context.getString(R.string.firestore_database_id)
    FirebaseFirestore.getInstance(dbId)
  }

  fun observeAuthUser(): Flow<FirebaseUser?> = callbackFlow {
    val listener = FirebaseAuth.AuthStateListener { firebaseAuth ->
      trySend(firebaseAuth.currentUser)
    }
    auth.addAuthStateListener(listener)
    awaitClose { auth.removeAuthStateListener(listener) }
  }

  /**
   * Optional native Google Sign-In using Jetpack CredentialManager + R.string.default_web_client_id.
   * Never blocks guest booking or WebView usage.
   */
  suspend fun signInWithGoogle(activityContext: Context): Result<FirebaseUser> {
    return try {
      val serverClientId = context.getString(R.string.default_web_client_id)
      val googleOption = GetSignInWithGoogleOption.Builder(serverClientId).build()
      val request = GetCredentialRequest.Builder()
        .addCredentialOption(googleOption)
        .build()

      val credentialManager = CredentialManager.create(activityContext)
      val response = credentialManager.getCredential(activityContext, request)
      val credential = response.credential
      if (credential is CustomCredential &&
        credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
      ) {
        val googleIdTokenCredential = GoogleIdTokenCredential.createFrom(credential.data)
        val firebaseCred = GoogleAuthProvider.getCredential(googleIdTokenCredential.idToken, null)
        val authResult = auth.signInWithCredential(firebaseCred).await()
        val user = authResult.user ?: return Result.failure(IllegalStateException("Firebase user missing"))
        Result.success(user)
      } else {
        Result.failure(IllegalStateException("Unsupported credential type"))
      }
    } catch (e: GetCredentialCancellationException) {
      Result.failure(e)
    } catch (e: Exception) {
      Log.w(tag, "Google Sign-In failed: ${e.message}")
      Result.failure(e)
    }
  }

  suspend fun syncUserBookingSummary(bookingCode: String, status: String): Result<Unit> {
    val uid = auth.currentUser?.uid ?: return Result.failure(IllegalStateException("Not signed in"))
    return try {
      firestore
        .collection("users")
        .document(uid)
        .collection("bookings")
        .document(bookingCode)
        .set(mapOf("bookingCode" to bookingCode, "status" to status))
        .await()
      Result.success(Unit)
    } catch (e: Exception) {
      Log.w(tag, "Firestore booking sync failed: ${e.message}")
      Result.failure(e)
    }
  }
}
